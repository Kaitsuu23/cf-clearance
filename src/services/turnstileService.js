/**
 * Cloudflare Turnstile solver menggunakan puppeteer-real-browser.
 *
 * turnstile-min:
 *   Navigasi ke origin URL (bypass WAF kalau perlu), lalu inject widget Turnstile
 *   langsung ke DOM via addScriptTag + render manual. Butuh sitekey eksplisit.
 *   Cocok untuk dapat token tanpa load full page. ~10-30 detik.
 *
 * turnstile-max:
 *   Buka halaman asli, intercept callback turnstile.render, tunggu browser
 *   selesaikan widget secara alami. Sitekey auto-detect dari DOM. ~15-40 detik.
 *
 * Token TTL ~300 detik — JANGAN di-cache, return langsung ke caller.
 */
import { acquirePage } from '../utils/browserPool.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

const TURNSTILE_TIMEOUT_MS = env.bypassTimeoutMs;
const POLL_MS = 600;

const CF_CHALLENGE_PATTERNS = [
  /just a moment/i,
  /performing security verification/i,
  /cf_chl_opt/i,
  /challenge-platform/i,
  /attention required.*cloudflare/i,
];

const isChallengePage = (title = '') =>
  CF_CHALLENGE_PATTERNS.some((re) => re.test(title));

const isChallengeUrl = (url = '') =>
  url.includes('__cf_chl') || url.includes('challenge-platform');

// Script intercept yang di-inject via page.evaluate setelah halaman load
const INTERCEPT_JS = `(function () {
  window.__tsToken  = window.__tsToken  || null;
  window.__tsParams = window.__tsParams || null;
  const wrap = (ts) => {
    if (!ts || ts.__prb_wrapped) return ts;
    const orig = ts.render.bind(ts);
    ts.render = (container, params = {}) => {
      window.__tsParams = { sitekey: params.sitekey || null };
      const cb = params.callback;
      params.callback = (token) => {
        window.__tsToken = token;
        if (typeof cb === 'function') cb(token);
      };
      return orig(container, params);
    };
    ts.__prb_wrapped = true;
    return ts;
  };
  if (window.turnstile) {
    wrap(window.turnstile);
  } else {
    let _ts;
    Object.defineProperty(window, 'turnstile', {
      configurable: true,
      get: () => _ts,
      set: (val) => { _ts = wrap(val); },
    });
  }
})();`;

/**
 * Poll token dari window.__tsToken atau input[name="cf-turnstile-response"].
 */
const waitForToken = async (page, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    try {
      const result = await page.evaluate(() => {
        if (window.__tsToken && window.__tsToken.length > 20) {
          return { token: window.__tsToken, sitekey: window.__tsParams?.sitekey || null };
        }
        const input = document.querySelector('input[name="cf-turnstile-response"]');
        if (input?.value && input.value.length > 20) {
          const sk = document.querySelector('.cf-turnstile, [data-sitekey]')
            ?.getAttribute('data-sitekey') || window.__tsParams?.sitekey || null;
          return { token: input.value, sitekey: sk };
        }
        return null;
      });
      if (result?.token) return result;
    } catch { /* page navigating */ }
  }
  return null;
};

/**
 * Tunggu WAF challenge selesai:
 * cf_clearance muncul + title bersih + URL tidak di challenge path.
 */
const waitForWafClear = async (page, timeoutMs, settleMs = 2000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    try {
      const [cookies, title, currentUrl] = await Promise.all([
        page.cookies(),
        page.title(),
        page.url(),
      ]);
      if (
        cookies.some((c) => c.name === 'cf_clearance') &&
        !isChallengePage(title) &&
        !isChallengeUrl(currentUrl)
      ) {
        logger.info('WAF cleared', { title, url: currentUrl });
        await new Promise((r) => setTimeout(r, settleMs));
        return true;
      }
    } catch { /* navigating */ }
  }
  return false;
};

/**
 * turnstile-min:
 *  1. Navigasi ke origin URL (bukan path spesifik) — bypass WAF kalau perlu
 *  2. Inject intercept script
 *  3. Tambah div widget ke DOM
 *  4. Load CF script via addScriptTag (punya network context valid karena goto sudah dilakukan)
 *  5. Render widget secara explicit dengan sitekey
 *  6. Poll token
 */
export const solveTurnstileMin = async (url, sitekey, { timeoutMs = TURNSTILE_TIMEOUT_MS } = {}) => {
  const { page, release } = await acquirePage();
  const startedAt = Date.now();

  try {
    // Navigasi ke URL yang diberikan langsung (bukan strip ke origin)
    // Sitekey di-bind ke hostname, bukan path — tapi navigasi ke halaman asli
    // lebih aman agar resource CF lain (cookie, fingerprint) sudah ter-load
    logger.info('Turnstile-min: navigating to url', { url, sitekey });

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

    // Bypass WAF kalau kena interstitial
    const title0 = await page.title().catch(() => '');
    if (isChallengePage(title0)) {
      logger.info('Turnstile-min: WAF detected, waiting...', { title: title0 });
      const rem = timeoutMs - (Date.now() - startedAt) - 15000;
      const cleared = await waitForWafClear(page, rem, 2500);
      if (!cleared) {
        throw new AppError(`WAF did not clear within ${timeoutMs}ms`, 504, 'WAF_TIMEOUT', { url });
      }
      logger.info('Turnstile-min: WAF cleared');
    }

    // Inject intercept script
    await page.evaluate(INTERCEPT_JS).catch(() => {});

    // Cek dulu apakah halaman sudah punya Turnstile script/widget
    const pageAlreadyHasTurnstile = await page.evaluate(() =>
      typeof window.turnstile !== 'undefined' ||
      !!document.querySelector('script[src*="turnstile"]') ||
      !!document.querySelector('.cf-turnstile, [data-sitekey]')
    ).catch(() => false);

    logger.info('Turnstile-min: page scan', { pageAlreadyHasTurnstile });

    if (pageAlreadyHasTurnstile && typeof window !== 'undefined') {
      // Halaman sudah ada turnstile — tunggu saja token dari widget asli
      logger.info('Turnstile-min: page has turnstile, polling native widget');
    } else {
      // Inject widget kita sendiri
      await page.evaluate(() => {
        const existing = document.getElementById('__ts_widget');
        if (existing) existing.remove();
        const div = document.createElement('div');
        div.id = '__ts_widget';
        div.style.cssText = 'position:fixed;top:10px;left:10px;z-index:99999';
        document.body.appendChild(div);
      });

      // Load CF Turnstile script — gunakan versioned URL langsung (hindari redirect 302)
      logger.info('Turnstile-min: loading CF script');
      const addTagOk = await page.addScriptTag({
        url: 'https://challenges.cloudflare.com/turnstile/v0/b/9bc446e81c12/api.js',
      }).then(() => true).catch(() => false);

      if (!addTagOk) {
        // Fallback: inject via DOM eval
        await page.evaluate(() => {
          return new Promise((resolve) => {
            const s = document.createElement('script');
            s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
            s.onload = resolve;
            s.onerror = resolve;
            document.head.appendChild(s);
          });
        }).catch(() => {});
        logger.warn('Turnstile-min: addScriptTag failed, used DOM inject fallback');
      }

      // Tunggu window.turnstile muncul
      const tsReady = await page.waitForFunction(
        () => typeof window.turnstile !== 'undefined',
        { timeout: 30000, polling: 300 }
      ).then(() => true).catch(() => false);

      if (tsReady) {
        // Render widget kita sendiri
        await page.evaluate((sk) => {
          if (window.turnstile && document.getElementById('__ts_widget')) {
            window.turnstile.render('#__ts_widget', {
              sitekey: sk,
              callback: (token) => { window.__tsToken = token; },
            });
          }
        }, sitekey).catch(() => {});
        logger.info('Turnstile-min: widget rendered', { sitekey });
      } else {
        logger.warn('Turnstile-min: window.turnstile not ready, polling anyway');
      }
    }

    logger.info('Turnstile-min: widget rendered, polling for token', { sitekey });

    const remaining = timeoutMs - (Date.now() - startedAt);
    const result = await waitForToken(page, remaining);

    if (!result?.token) {
      throw new AppError(
        `Turnstile token not received within ${timeoutMs}ms (turnstile-min)`,
        504,
        'TURNSTILE_TIMEOUT',
        { url, sitekey }
      );
    }

    const solveTimeMs = Date.now() - startedAt;
    logger.info('Turnstile-min solved', { solveTimeMs, tokenLen: result.token.length });

    return {
      token: result.token,
      sitekey: result.sitekey || sitekey,
      url,
      mode: 'turnstile-min',
      solveTimeMs,
    };
  } finally {
    await release();
  }
};

/**
 * turnstile-max:
 *  1. Navigasi ke URL target (bypass WAF kalau perlu)
 *  2. Intercept network response dari CF Turnstile endpoint
 *  3. Juga poll via JS callback sebagai fallback
 */
export const solveTurnstileMax = async (url, { timeoutMs = TURNSTILE_TIMEOUT_MS } = {}) => {
  const { page, release } = await acquirePage();
  const startedAt = Date.now();

  // cdpClient di-declare di luar try agar bisa di-access di finally
  let cdpClient = null;
  let networkToken = null;

  try {
    // Setup CDP Network intercept SEBELUM navigasi
    // Pattern dari screenshot: challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/...
    cdpClient = await page.createCDPSession();
    await cdpClient.send('Network.enable');
    await cdpClient.send('Fetch.enable', {
      patterns: [
        { urlPattern: '*challenges.cloudflare.com/cdn-cgi/challenge-platform*turnstile*', requestStage: 'Response' },
        { urlPattern: '*challenges.cloudflare.com/turnstile*token*', requestStage: 'Response' },
        { urlPattern: '*challenges.cloudflare.com/cdn-cgi/turnstile*', requestStage: 'Response' },
      ],
    }).catch(() => {});

    cdpClient.on('Fetch.requestPaused', async (params) => {
      try {
        const bodyResp = await cdpClient.send('Fetch.getResponseBody', { requestId: params.requestId });
        const text = bodyResp.base64Encoded
          ? Buffer.from(bodyResp.body, 'base64').toString()
          : bodyResp.body;
        // Token ada di response body
        const match = text.match(/"token"\s*:\s*"([^"]{20,})"/)
          || text.match(/token=([A-Za-z0-9._\-]{20,})/);
        if (match) {
          networkToken = match[1];
          logger.info('Turnstile-max: token captured from network', { tokenLen: networkToken.length, url: params.request?.url });
        }
      } catch { /* ignore */ }
      cdpClient.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
    });

    logger.info('Turnstile-max: navigating to target', { url });
    // Pakai networkidle2 untuk SPA/React yang butuh semua JS load dulu
    await page.goto(url, { waitUntil: 'networkidle2', timeout: timeoutMs }).catch(async () => {
      // Fallback ke domcontentloaded kalau networkidle2 timeout
      logger.warn('Turnstile-max: networkidle2 timeout, using domcontentloaded');
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    });

    // Inject intercept JS setelah halaman load
    await page.evaluate(INTERCEPT_JS).catch(() => {});

    // Bypass WAF kalau kena interstitial
    const title0 = await page.title().catch(() => '');
    if (isChallengePage(title0)) {
      logger.info('Turnstile-max: WAF detected, waiting...', { title: title0 });
      const rem = timeoutMs - (Date.now() - startedAt) - 15000;
      const cleared = await waitForWafClear(page, rem, 2500);
      if (!cleared) {
        throw new AppError(`WAF did not clear within ${timeoutMs}ms`, 504, 'WAF_TIMEOUT', { url });
      }
      await page.evaluate(INTERCEPT_JS).catch(() => {});
    }

    // Tunggu widget Turnstile muncul di DOM
    logger.info('Turnstile-max: waiting for Turnstile widget...');

    // CF script ada (render=explicit) tapi window.turnstile butuh waktu load
    // Tunggu window.turnstile tersedia DULU, baru intercept + tunggu render dipanggil
    // Extra wait untuk React/Next.js hydration
    await new Promise((r) => setTimeout(r, 2000));

    const tsScriptReady = await page.waitForFunction(
      () => typeof window.turnstile !== 'undefined',
      { timeout: 20000, polling: 300 }
    ).then(() => true).catch(() => false);

    logger.info('Turnstile-max: window.turnstile ready', { tsScriptReady });

    if (tsScriptReady) {
      // Re-inject intercept SETELAH window.turnstile tersedia agar wrap jalan
      await page.evaluate(INTERCEPT_JS).catch(() => {});

      // Halaman call turnstile.render() secara explicit — trigger dengan re-render semua container
      // yang ada (termasuk container yang belum di-render oleh halaman)
      await page.evaluate((interceptJs) => {
        // Cari semua div yang ada data-sitekey atau class cf-turnstile
        const containers = document.querySelectorAll('.cf-turnstile, [data-sitekey]');
        if (containers.length > 0 && window.turnstile) {
          containers.forEach((el) => {
            const sk = el.getAttribute('data-sitekey') || el.getAttribute('sitekey');
            if (sk) {
              window.__tsToken = null;
              window.turnstile.render(el, {
                sitekey: sk,
                callback: (token) => { window.__tsToken = token; },
              });
            }
          });
        }
        // Kalau halaman punya render=explicit, CF tidak auto-render
        // Halaman harus call turnstile.ready(() => turnstile.render(...))
        // Kita wrap ready() juga untuk capture saat itu
        if (window.turnstile && typeof window.turnstile.ready === 'function') {
          const origReady = window.turnstile.ready.bind(window.turnstile);
          window.turnstile.ready = (cb) => {
            origReady(() => {
              eval(interceptJs); // re-inject intercept di dalam ready callback
              if (typeof cb === 'function') cb();
            });
          };
        }
      }, INTERCEPT_JS).catch(() => {});
    }

    const widgetFound = await page.waitForFunction(
      () =>
        typeof window.turnstile !== 'undefined' ||
        !!document.querySelector('.cf-turnstile, [data-sitekey]') ||
        !!document.querySelector('iframe[src*="challenges.cloudflare.com"]') ||
        !!document.querySelector('iframe[src*="turnstile"]'),
      { timeout: 5000, polling: 400 }
    ).then(() => true).catch(() => false);

    logger.info('Turnstile-max: widget scan', { widgetFound });

    // Re-inject intercept setelah widget muncul
    await page.evaluate(INTERCEPT_JS).catch(() => {});

    // Baca sitekey dari iframe src (pola dari aipaycards.com)
    // URL contoh: .../0x4AAAAAACVC8DJ-fgqQ1BgU/auto/fbE/new/flexible?lang=auto
    const sitekeyFromDom = await page.evaluate(() => {
      const cfDiv = document.querySelector('.cf-turnstile, [data-sitekey]');
      if (cfDiv) return cfDiv.getAttribute('data-sitekey') || cfDiv.getAttribute('sitekey');
      const iframes = document.querySelectorAll('iframe');
      for (const iframe of iframes) {
        const src = iframe.src || '';
        if (!src.includes('cloudflare') && !src.includes('turnstile')) continue;
        const skMatch = src.match(/turnstile\/[^/]+\/[^/]+\/([0-9a-zA-Z_-]{20,})\//);
        if (skMatch) return skMatch[1];
        try {
          const u = new URL(src);
          return u.searchParams.get('sitekey') || u.searchParams.get('k');
        } catch { /* ignore */ }
      }
      // Coba dari __tsParams yang di-capture intercept
      return window.__tsParams?.sitekey || null;
    }).catch(() => null);

    logger.info('Turnstile-max: sitekey', { sitekeyFromDom });

    // Re-render widget untuk pastikan callback kita ter-trigger
    if (sitekeyFromDom && typeof window !== 'undefined') {
      await page.evaluate((sk) => {
        window.__tsToken = null;
        if (typeof window.turnstile === 'undefined') return;
        try {
          const widgets = document.querySelectorAll('.cf-turnstile, [data-sitekey]');
          if (widgets.length > 0) {
            widgets.forEach((el) => {
              try { window.turnstile.reset(el); } catch { /* ignore */ }
              window.turnstile.render(el, {
                sitekey: sk,
                callback: (token) => { window.__tsToken = token; },
              });
            });
          } else {
            // Tidak ada div visible, inject hidden container
            let div = document.getElementById('__ts_fallback');
            if (!div) {
              div = document.createElement('div');
              div.id = '__ts_fallback';
              div.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;opacity:0.01;pointer-events:none';
              document.body.appendChild(div);
            }
            window.turnstile.render('#__ts_fallback', {
              sitekey: sk,
              callback: (token) => { window.__tsToken = token; },
            });
          }
        } catch { /* ignore */ }
      }, sitekeyFromDom).catch(() => {});
      logger.info('Turnstile-max: re-rendered with callback');
    }

    const remaining = timeoutMs - (Date.now() - startedAt);

    // Poll: network token (CDP) ATAU JS token
    const result = await (async () => {
      const deadline = Date.now() + remaining;
      while (Date.now() < deadline) {
        if (networkToken) return { token: networkToken, sitekey: sitekeyFromDom };
        await new Promise((r) => setTimeout(r, POLL_MS));
        if (networkToken) return { token: networkToken, sitekey: sitekeyFromDom };
        try {
          const r = await page.evaluate(() => {
            if (window.__tsToken?.length > 20)
              return { token: window.__tsToken, sitekey: window.__tsParams?.sitekey || null };
            const inp = document.querySelector('input[name="cf-turnstile-response"]');
            if (inp?.value?.length > 20) return { token: inp.value, sitekey: null };
            return null;
          });
          if (r?.token) return r;
        } catch { /* skip */ }
      }
      return networkToken ? { token: networkToken, sitekey: sitekeyFromDom } : null;
    })();

    if (!result?.token) {
      throw new AppError(
        `Turnstile token not received within ${timeoutMs}ms (turnstile-max)`,
        504,
        'TURNSTILE_TIMEOUT',
        { url }
      );
    }

    const [cookies, userAgent] = await Promise.all([
      page.cookies().catch(() => []),
      page.evaluate(() => navigator.userAgent).catch(() => ''),
    ]);

    const solveTimeMs = Date.now() - startedAt;
    logger.info('Turnstile-max solved', { solveTimeMs, tokenLen: result.token.length });

    return {
      token: result.token,
      sitekey: result.sitekey || sitekeyFromDom,
      url,
      mode: 'turnstile-max',
      solveTimeMs,
      cookies,
      userAgent,
    };
  } finally {
    if (cdpClient) await cdpClient.detach().catch(() => {});
    await release();
  }
};
