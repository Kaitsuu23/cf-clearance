/**
 * Cloudflare Turnstile solver menggunakan puppeteer-real-browser.
 *
 * turnstile-min:
 *   Navigasi ke origin URL (bypass WAF kalau perlu), lalu inject widget Turnstile
 *   langsung ke DOM via addScriptTag + render manual. Butuh sitekey eksplisit.
 *   Cocok untuk dapat token tanpa load full page. ~5-20 detik.
 *
 * turnstile-max:
 *   Buka halaman asli, intercept callback turnstile.render, tunggu browser
 *   selesaikan widget secara alami. Sitekey auto-detect dari DOM. ~10-40 detik.
 *
 * Token TTL ~300 detik — JANGAN di-cache, return langsung ke caller.
 *
 * Optimasi:
 *   - Poll interval kecil (env.solverPollMs) => token lebih cepat tertangkap.
 *   - Capture token via CDP Network domain (non-blocking) — tidak lagi
 *     mem-pause request seperti Fetch.enable, jadi halaman tidak pernah stall.
 *   - Navigasi turnstile-min ke origin (hostname saja) => load lebih ringan.
 *   - Resource blocking (image/media/font) dari browserPool.
 */
import { acquirePage } from '../utils/browserPool.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import {
  isChallengeTitle,
  waitForChallengeClear,
  sleep,
} from '../utils/cfChallenge.js';

const TURNSTILE_TIMEOUT_MS = env.bypassTimeoutMs;
const POLL_MS = env.solverPollMs;

// Versioned URL menghindari redirect 302; base URL sebagai fallback kalau
// versi berubah/di-rotate oleh Cloudflare.
const TURNSTILE_SCRIPT =
  'https://challenges.cloudflare.com/turnstile/v0/b/9bc446e81c12/api.js';
const TURNSTILE_SCRIPT_FALLBACK = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

const MIN_TOKEN_LEN = 20;

// Script intercept yang di-inject via page.evaluate setelah halaman load
const INTERCEPT_JS = `(function () {
  window.__tsToken  = window.__tsToken  || null;
  window.__tsParams = window.__tsParams || null;
  const wrap = (ts) => {
    if (!ts || ts.__prb_wrapped) return ts;
    // Defensif: script Turnstile bisa meng-assign objek sebelum render() siap.
    // Tanpa guard ini, setter bisa throw & mematahkan inisialisasi Turnstile.
    if (typeof ts.render !== 'function') return ts;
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

/** Baca token dari window.__tsToken atau input[name="cf-turnstile-response"]. */
const readToken = (page) =>
  page.evaluate((minLen) => {
    if (window.__tsToken && window.__tsToken.length > minLen) {
      return { token: window.__tsToken, sitekey: window.__tsParams?.sitekey || null };
    }
    const input = document.querySelector('input[name="cf-turnstile-response"]');
    if (input?.value && input.value.length > minLen) {
      const sk = document.querySelector('.cf-turnstile, [data-sitekey]')
        ?.getAttribute('data-sitekey') || window.__tsParams?.sitekey || null;
      return { token: input.value, sitekey: sk };
    }
    return null;
  }, MIN_TOKEN_LEN).catch(() => null);

/**
 * Poll token dari window.__tsToken atau input[name="cf-turnstile-response"].
 * @param {() => (string|null)} [getNetworkToken] - opsi: token dari capture network
 */
const waitForToken = async (page, timeoutMs, getNetworkToken = null) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const netToken = getNetworkToken?.();
    if (netToken) return { token: netToken, sitekey: null };

    const result = await readToken(page);
    if (result?.token) return result;

    await sleep(POLL_MS);
  }
  return null;
};

/** Pastikan window.turnstile tersedia; inject script kalau belum ada. */
const ensureTurnstileScript = async (page, timeoutMs) => {
  const already = await page.evaluate(() => typeof window.turnstile !== 'undefined')
    .catch(() => false);
  if (already) return true;

  // Halaman sering memuat script Turnstile sendiri (async) — tunggu sebentar
  // sebelum inject duplikat. Ini mencegah race & menghindari injeksi ganda.
  const naturalReady = await page.waitForFunction(
    () => typeof window.turnstile !== 'undefined',
    { timeout: Math.min(8000, Math.max(2000, timeoutMs)), polling: 200 }
  ).then(() => true).catch(() => false);
  if (naturalReady) return true;

  const inject = async (src) => {
    const ok = await page.addScriptTag({ url: src }).then(() => true).catch(() => false);
    if (ok) return;
    // Fallback: inject via DOM (mis. kalau addScriptTag di-block).
    await page.evaluate((s) => new Promise((resolve) => {
      const el = document.createElement('script');
      el.src = s;
      el.onload = resolve;
      el.onerror = resolve;
      document.head.appendChild(el);
    }), src).catch(() => {});
  };

  const waitReady = (budget) =>
    page.waitForFunction(() => typeof window.turnstile !== 'undefined', {
      timeout: budget,
      polling: 200,
    }).then(() => true).catch(() => false);

  const budget = Math.max(5000, Math.min(timeoutMs, 30000));

  await inject(TURNSTILE_SCRIPT);
  if (await waitReady(budget)) return true;

  logger.warn('Turnstile: versioned script not ready, trying base url');
  await inject(TURNSTILE_SCRIPT_FALLBACK);
  return waitReady(budget);
};

/** Pastikan container ada, lalu render widget dengan callback token. */
const renderWidget = async (page, { sitekey, selector = null } = {}) => {
  return page.evaluate(({ sk, selector, minLen }) => {
    if (typeof window.turnstile === 'undefined') return false;

    let el = selector ? document.querySelector(selector) : null;
    if (!el) el = document.querySelector('.cf-turnstile, [data-sitekey]');
    if (!el) {
      el = document.getElementById('__ts_widget');
      if (!el) {
        el = document.createElement('div');
        el.id = '__ts_widget';
        el.style.cssText = 'position:fixed;top:10px;left:10px;z-index:99999;width:0;height:0;overflow:hidden';
        document.body.appendChild(el);
      }
    }

    const key = sk || el.getAttribute('data-sitekey') || el.getAttribute('sitekey');
    if (!key) return false;

    window.__tsToken = null;
    try { window.turnstile.reset(el); } catch { /* belum di-render */ }
    try {
      window.turnstile.render(el, {
        sitekey: key,
        callback: (token) => { if (token?.length > minLen) window.__tsToken = token; },
      });
      return true;
    } catch {
      return false;
    }
  }, { sk: sitekey || null, selector, minLen: MIN_TOKEN_LEN }).catch(() => false);
};

/** Extract sitekey dari DOM (div[data-sitekey] / iframe src / intercept params). */
const extractSitekey = (page) =>
  page.evaluate(() => {
    const cfDiv = document.querySelector('.cf-turnstile, [data-sitekey]');
    if (cfDiv) {
      const sk = cfDiv.getAttribute('data-sitekey') || cfDiv.getAttribute('sitekey');
      if (sk) return sk;
    }
    const iframes = document.querySelectorAll('iframe');
    for (const iframe of iframes) {
      const src = iframe.src || '';
      if (!src.includes('cloudflare') && !src.includes('turnstile')) continue;
      const skMatch = src.match(/turnstile\/[^/]+\/[^/]+\/([0-9a-zA-Z_-]{20,})\//);
      if (skMatch) return skMatch[1];
      try {
        const u = new URL(src);
        const fromQuery = u.searchParams.get('sitekey') || u.searchParams.get('k');
        if (fromQuery) return fromQuery;
      } catch { /* ignore */ }
    }
    return window.__tsParams?.sitekey || null;
  }).catch(() => null);

/** Navigasi dengan fallback: coba `primary`, kalau gagal coba `secondary`. */
const gotoWithFallback = async (page, primary, secondary, timeoutMs) => {
  try {
    await page.goto(primary, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    return primary;
  } catch (err) {
    if (!secondary || secondary === primary) throw err;
    logger.warn('Turnstile: primary navigation failed, using fallback', {
      primary,
      error: err.message,
    });
    await page.goto(secondary, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    return secondary;
  }
};

/** Bypass WAF interstitial kalau terdeteksi; throw kalau timeout. */
const bypassWafIfNeeded = async (page, timeoutMs, startedAt, label) => {
  const title0 = await page.title().catch(() => '');
  if (!isChallengeTitle(title0)) return;

  logger.info(`${label}: WAF detected, waiting...`, { title: title0 });
  const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt) - 15000);
  const { cleared } = await waitForChallengeClear(page, remaining, {
    pollMs: POLL_MS,
    settleMs: 2500,
  });

  if (!cleared) {
    throw new AppError(`WAF did not clear within ${timeoutMs}ms`, 504, 'WAF_TIMEOUT');
  }
  logger.info(`${label}: WAF cleared`);
};

/**
 * turnstile-min:
 *  1. Navigasi ke origin (hostname) — bypass WAF kalau perlu
 *  2. Inject intercept script
 *  3. Pastikan script Turnstile tersedia
 *  4. Render widget explicit dengan sitekey
 *  5. Poll token
 */
export const solveTurnstileMin = async (url, sitekey, { timeoutMs = TURNSTILE_TIMEOUT_MS } = {}) => {
  const { page, release } = await acquirePage();
  const startedAt = Date.now();

  try {
    const origin = new URL(url).origin;

    // Navigasi ke origin dulu (lebih ringan). Sitekey terikat ke hostname,
    // bukan path, jadi origin sudah cukup untuk fingerprint & cookie CF.
    logger.info('Turnstile-min: navigating', { origin, sitekey });
    await gotoWithFallback(page, origin, url, timeoutMs);

    await bypassWafIfNeeded(page, timeoutMs, startedAt, 'Turnstile-min');

    // Pastikan Turnstile sudah load DULU (page sendiri biasanya memuatnya async),
    // baru pasang intercept — supaya wrap() tidak mematahkan inisialisasi script.
    const budget = Math.max(8000, timeoutMs - (Date.now() - startedAt));
    const tsReady = await ensureTurnstileScript(page, budget);
    if (!tsReady) {
      logger.warn('Turnstile-min: window.turnstile not ready, polling anyway');
    }

    await page.evaluate(INTERCEPT_JS).catch(() => {});
    await renderWidget(page, { sitekey });
    logger.info('Turnstile-min: widget rendered', { sitekey });

    const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt));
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
 *  1. Setup CDP Network capture (non-blocking) untuk token di response body
 *  2. Navigasi ke URL target (bypass WAF kalau perlu)
 *  3. Intercept callback turnstile.render
 *  4. Auto-detect sitekey, render ulang, poll token JS / network
 */
export const solveTurnstileMax = async (url, { timeoutMs = TURNSTILE_TIMEOUT_MS } = {}) => {
  const { page, release } = await acquirePage();
  const startedAt = Date.now();

  let cdpClient = null;
  let networkToken = null;

  try {
    // Capture token dari response body CF — pakai Network domain (non-blocking)
    // supaya request tidak pernah di-pause seperti Fetch.enable.
    cdpClient = await page.createCDPSession();
    await cdpClient.send('Network.enable');

    const turnstileRequestIds = new Set();

    cdpClient.on('Network.responseReceived', ({ requestId, response }) => {
      const u = response?.url || '';
      if (
        u.includes('challenges.cloudflare.com') &&
        (u.includes('turnstile') || u.includes('challenge-platform'))
      ) {
        turnstileRequestIds.add(requestId);
      }
    });

    cdpClient.on('Network.loadingFinished', ({ requestId }) => {
      if (networkToken || !turnstileRequestIds.has(requestId)) return;
      turnstileRequestIds.delete(requestId);
      (async () => {
        try {
          const bodyResp = await cdpClient.send('Network.getResponseBody', { requestId });
          const text = bodyResp.base64Encoded
            ? Buffer.from(bodyResp.body, 'base64').toString()
            : bodyResp.body;
          const match = text.match(/"token"\s*:\s*"([^"]{20,})"/)
            || text.match(/token=([A-Za-z0-9._\-]{20,})/);
          if (match && !networkToken) {
            networkToken = match[1];
            logger.info('Turnstile-max: token captured from network', {
              tokenLen: networkToken.length,
            });
          }
        } catch { /* body tidak tersedia — abaikan */ }
      })();
    });

    logger.info('Turnstile-max: navigating to target', { url });
    // networkidle2 untuk SPA/React yang butuh semua JS load dulu; fallback
    // ke domcontentloaded kalau timeout.
    await page.goto(url, { waitUntil: 'networkidle2', timeout: timeoutMs }).catch(async () => {
      logger.warn('Turnstile-max: networkidle2 timeout, using domcontentloaded');
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    });

    // Inject intercept JS setelah halaman load
    await page.evaluate(INTERCEPT_JS).catch(() => {});

    await bypassWafIfNeeded(page, timeoutMs, startedAt, 'Turnstile-max');

    // Tunggu widget Turnstile muncul + React/Next.js hydration
    logger.info('Turnstile-max: waiting for Turnstile widget...');
    await sleep(1500);

    await page.waitForFunction(
      () =>
        typeof window.turnstile !== 'undefined' ||
        !!document.querySelector('.cf-turnstile, [data-sitekey]') ||
        !!document.querySelector('iframe[src*="challenges.cloudflare.com"]') ||
        !!document.querySelector('iframe[src*="turnstile"]'),
      { timeout: 8000, polling: 300 }
    ).then(() => true).catch(() => false);

    // Pastikan window.turnstile tersedia (halaman mungkin render=explicit)
    const budget = Math.max(8000, timeoutMs - (Date.now() - startedAt));
    await ensureTurnstileScript(page, budget);

    // Re-inject intercept SETELAH window.turnstile tersedia agar wrap jalan
    await page.evaluate(INTERCEPT_JS).catch(() => {});

    // Re-render widget dengan callback kita supaya token pasti tertangkap
    const sitekeyFromDom = await extractSitekey(page);
    logger.info('Turnstile-max: sitekey', { sitekeyFromDom });
    await renderWidget(page, { sitekey: sitekeyFromDom });

    const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt));
    const result = await waitForToken(page, remaining, () => networkToken);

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
