import { acquirePage } from '../utils/browserPool.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { getSession, setSession } from './sessionCache.js';

const DEFAULT_TIMEOUT_MS = env.bypassTimeoutMs;
const CHALLENGE_SETTLE_MS = env.challengeSettleMs;
const POLL_INTERVAL_MS = 500;
const inflightByOrigin = new Map();

const CF_CHALLENGE_PATTERNS = [
  /just a moment/i,
  /cf_chl_opt/i,
  /challenge-platform/i,
  /cf-browser-verification/i,
  /attention required.*cloudflare/i,
];

const isChallengeTitle = (title = '') =>
  CF_CHALLENGE_PATTERNS.some((re) => re.test(title));

/**
 * Poll sampai cf_clearance muncul ATAU title bersih dari challenge.
 * Return cookies snapshot saat kondisi terpenuhi.
 */
const waitForBypass = async (page, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

    try {
      const [cookies, title] = await Promise.all([
        page.cookies(),
        page.title().catch(() => ''),
      ]);
      const hasCf = cookies.some((c) => c.name === 'cf_clearance');
      if (!isChallengeTitle(title) && (hasCf || title)) {
        logger.info(hasCf ? 'cf_clearance cookie detected — challenge cleared' : 'Challenge title cleared', { title });
        return { cleared: true };
      }
    } catch { /* page navigating, skip */ }
  }

  // Last check
  try {
    const cookies = await page.cookies();
    if (cookies.some((c) => c.name === 'cf_clearance')) {
      return { cleared: true };
    }
  } catch { /* ignore */ }

  return { cleared: false };
};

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

      // Hapus cookie lama khusus untuk target URL sebelum navigasi,
      // agar waitForBypass tidak mendeteksi cf_clearance lama yang sudah expired/invalid.
      const oldCookies = await page.cookies(url).catch(() => []);
      if (oldCookies.length > 0) {
        await page.deleteCookie(...oldCookies).catch(() => {});
        logger.info('Cleared old browser cookies for target', { url, count: oldCookies.length });
      }

      logger.info('Navigating to target', { url });
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

      const title0 = await page.title().catch(() => '');

      if (isChallengeTitle(title0)) {
        logger.info('CF challenge detected, waiting...', { url, title: title0 });

        const remaining = timeoutMs - (Date.now() - startedAt);
        const { cleared } = await waitForBypass(page, remaining);

        if (!cleared) {
          throw new AppError(
            `Cloudflare challenge did not clear within ${timeoutMs}ms for ${url}`,
            504,
            'CHALLENGE_TIMEOUT',
            { url }
          );
        }

        // Tunggu page settle setelah challenge resolve — CF biasanya redirect sekali lagi
        await new Promise((r) => setTimeout(r, CHALLENGE_SETTLE_MS));
      }

      // Ambil semua data dari page yang sudah di-bypass
      // JANGAN navigate ulang — bisa trigger challenge baru
      const [cookies, userAgent, finalTitle] = await Promise.all([
        page.cookies(),
        page.evaluate(() => navigator.userAgent),
        page.title().catch(() => ''),
      ]);

      const solveTimeMs = Date.now() - startedAt;
      logger.info('WAF session obtained', {
        url,
        cookieCount: cookies.length,
        hasCfClearance: cookies.some((c) => c.name === 'cf_clearance'),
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

      const remaining = timeoutMs - (Date.now() - startedAt);
      const { cleared } = await waitForBypass(page, remaining);

      if (!cleared) {
        throw new AppError(
          `CF challenge did not clear within ${timeoutMs}ms for ${url}`,
          504,
          'CHALLENGE_TIMEOUT',
          { url }
        );
      }

      await new Promise((r) => setTimeout(r, CHALLENGE_SETTLE_MS));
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
