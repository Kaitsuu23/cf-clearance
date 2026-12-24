import { acquirePage } from '../utils/browserPool.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { getSession, setSession } from './sessionCache.js';
import { isChallengeTitle, waitForChallengeClear } from '../utils/cfChallenge.js';

const DEFAULT_TIMEOUT_MS = env.bypassTimeoutMs;
const CHALLENGE_SETTLE_MS = env.challengeSettleMs;
const POLL_INTERVAL_MS = env.solverPollMs;
const inflightByOrigin = new Map();

/**
 * Obtain a Cloudflare WAF session.
 *
 * PENTING: tidak ada navigate ulang setelah bypass.
 * Navigate ulang ke URL yang sama bisa trigger challenge baru di site agresif.
 * Cookie cf_clearance sudah valid dari navigasi pertama — langsung ambil saja.
 */
export const getWafSession = async (url, { timeoutMs = DEFAULT_TIMEOUT_MS, force = false } = {}) => {
  if (!force) {
    const cached = getSession(url);
    if (cached) return { ...cached, fromCache: true };
  }

  const targetOrigin = new URL(url).origin;
  if (inflightByOrigin.has(targetOrigin)) {
    logger.info('Joining inflight WAF solve', { origin: targetOrigin, url });
    return inflightByOrigin.get(targetOrigin);
  }

  const solvePromise = (async () => {
    const { page, release } = await acquirePage();
    const startedAt = Date.now();

    try {
      // Capture headers via CDP — tidak konflik dengan rebrowser patches
      const client = await page.createCDPSession();
      await client.send('Network.enable');

      let capturedHeaders = null;

      client.on('Network.requestWillBeSent', ({ request }) => {
        if (!capturedHeaders && request.url.startsWith(targetOrigin)) {
          capturedHeaders = request.headers;
        }
      });

      // Catatan: cookie lama sudah dibersihkan di acquirePage(), jadi tidak
      // perlu delete ulang di sini (menghindari round-trip CDP ekstra).

      logger.info('Navigating to target', { url });
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

      const title0 = await page.title().catch(() => '');

      if (isChallengeTitle(title0)) {
        logger.info('CF challenge detected, waiting...', { url, title: title0 });

        const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt));
        const { cleared } = await waitForChallengeClear(page, remaining, {
          pollMs: POLL_INTERVAL_MS,
          settleMs: CHALLENGE_SETTLE_MS,
        });

        if (!cleared) {
          throw new AppError(
            `Cloudflare challenge did not clear within ${timeoutMs}ms for ${url}`,
            504,
            'CHALLENGE_TIMEOUT',
            { url }
          );
        }
      }

      // Poll sampai jumlah cookie stabil (site set session cookie async via JS).
      // Batas 8 detik — kalau tidak bertambah lagi, lanjut.
      {
        const pollEnd = Date.now() + 8000;
        let prevCount = -1;
        let stableCount = 0;
        while (Date.now() < pollEnd) {
          await new Promise((r) => setTimeout(r, 400));
          const c = await page.cookies().catch(() => []);
          if (c.length === prevCount) {
            stableCount++;
            if (stableCount >= 3) break; // stabil 3x berturut-turut → selesai
          } else {
            stableCount = 0;
          }
          prevCount = c.length;
        }
      }

      // Ambil semua data dari page yang sudah di-bypass
      const [cookies, userAgent, finalTitle] = await Promise.all([
        page.cookies(),
        page.evaluate(() => navigator.userAgent),
        page.title().catch(() => ''),
      ]);

      const hasCfClearance = cookies.some((c) => c.name === 'cf_clearance');

      // Log warning kalau title masih challenge tapi cookie sudah ada (loop case)
      if (isChallengeTitle(finalTitle) && hasCfClearance) {
        logger.warn('WAF: title still challenge but cf_clearance present — using cookie', { url, finalTitle });
      }

      const solveTimeMs = Date.now() - startedAt;
      logger.info('WAF session obtained', {
        url,
        cookieCount: cookies.length,
        hasCfClearance,
        solveTimeMs,
      });

      const result = {
        cookies,
        headers: capturedHeaders || {},
        userAgent,
        url,
        title: finalTitle,
        solveTimeMs,
      };

      // Simpan ke cache
      const cached = setSession(url, result);
      return {
        ...result,
        sessionId: cached?.sessionId || null,
        cachedAt: cached?.cachedAt || null,
        expiresAt: cached?.expiresAt || null,
        fromCache: false,
      };
    } finally {
      await release();
    }
  })().finally(() => {
    inflightByOrigin.delete(targetOrigin);
  });

  inflightByOrigin.set(targetOrigin, solvePromise);
  return solvePromise;
};

/**
 * Fetch full HTML of a Cloudflare-protected page.
 * Bypass + ambil konten dalam satu navigasi.
 */
export const getPageSource = async (url, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {
  const { page, release } = await acquirePage();
  const startedAt = Date.now();

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

    const title0 = await page.title().catch(() => '');
    if (isChallengeTitle(title0)) {
      logger.info('CF challenge detected, waiting...', { url });

      const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt));
      const { cleared } = await waitForChallengeClear(page, remaining, {
        pollMs: POLL_INTERVAL_MS,
        settleMs: CHALLENGE_SETTLE_MS,
      });

      if (!cleared) {
        throw new AppError(
          `CF challenge did not clear within ${timeoutMs}ms for ${url}`,
          504,
          'CHALLENGE_TIMEOUT',
          { url }
        );
      }
    }

    const [html, cookies, userAgent, title] = await Promise.all([
      page.content(),
      page.cookies(),
      page.evaluate(() => navigator.userAgent),
      page.title().catch(() => ''),
    ]);

    const solveTimeMs = Date.now() - startedAt;
    logger.info('Page source obtained', { url, htmlLength: html.length, solveTimeMs });

    return { html, cookies, userAgent, title, solveTimeMs };
  } finally {
    await release();
  }
};
