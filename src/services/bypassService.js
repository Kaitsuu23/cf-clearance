import { acquirePage } from '../utils/browserPool.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

const DEFAULT_TIMEOUT_MS = env.bypassTimeoutMs;
const CHALLENGE_SETTLE_MS = env.challengeSettleMs;
const POLL_INTERVAL_MS = 800;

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
 * Poll sampai cf_clearance muncul ATAU title tidak lagi challenge.
 * Cek cookie adalah cara paling reliable — CF set cookie ini tepat setelah challenge selesai.
 */
const waitForBypass = async (page, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));

    // Primary check: cf_clearance cookie sudah ada?
    try {
      const cookies = await page.cookies();
      if (cookies.some((c) => c.name === 'cf_clearance')) {
        logger.info('cf_clearance cookie detected — challenge cleared');
        return { cleared: true, cookies };
      }
    } catch {
      // page mungkin sedang navigasi, lanjut polling
    }

    // Fallback: title sudah bersih?
    try {
      const title = await page.title();
      if (!isChallengeTitle(title)) {
        const cookies = await page.cookies().catch(() => []);
        return { cleared: true, cookies };
      }
    } catch {
      // skip
    }
  }

  // Satu cek terakhir sebelum timeout
  try {
    const cookies = await page.cookies();
    if (cookies.some((c) => c.name === 'cf_clearance')) {
      return { cleared: true, cookies };
    }
  } catch {
    // ignore
  }

  return { cleared: false, cookies: [] };
};

/**
 * Obtain a Cloudflare WAF session.
 * Returns cookies (including cf_clearance) + headers bound to this server's IP.
 */
export const getWafSession = async (url, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {
  const { page, release } = await acquirePage();
  const startedAt = Date.now();

  try {
    // Capture request headers via CDP
    const client = await page.createCDPSession();
    await client.send('Network.enable');
    let capturedHeaders = null;
    const targetOrigin = new URL(url).origin;

    client.on('Network.requestWillBeSent', (params) => {
      if (!capturedHeaders && params.request.url.startsWith(targetOrigin)) {
        capturedHeaders = params.request.headers;
      }
    });

    logger.info('Navigating to target', { url });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

    const title0 = await page.title().catch(() => '');

    if (isChallengeTitle(title0)) {
      logger.info('CF challenge detected, waiting...', { url, title: title0 });

      const remaining = timeoutMs - (Date.now() - startedAt);
      const { cleared, cookies: pollCookies } = await waitForBypass(page, remaining);

      if (!cleared) {
        throw new AppError(
          `Cloudflare challenge did not clear within ${timeoutMs}ms for ${url}`,
          504,
          'CHALLENGE_TIMEOUT',
          { url }
        );
      }

      await new Promise((r) => setTimeout(r, CHALLENGE_SETTLE_MS));
    }

    // Navigate ulang untuk capture headers post-challenge yang bersih
    capturedHeaders = null;
    const remainingNav = timeoutMs - (Date.now() - startedAt);
    if (remainingNav > 5000) {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: remainingNav });
      await new Promise((r) => setTimeout(r, 1500));
    }

    const [cookies, userAgent, finalTitle] = await Promise.all([
      page.cookies(),
      page.evaluate(() => navigator.userAgent),
      page.title().catch(() => ''),
    ]);

    if (isChallengeTitle(finalTitle)) {
      throw new AppError(
        `Page still showing CF challenge after bypass: "${finalTitle}"`,
        502,
        'BYPASS_FAILED',
        { url, title: finalTitle }
      );
    }

    const solveTimeMs = Date.now() - startedAt;
    logger.info('WAF session obtained', {
      url,
      cookieCount: cookies.length,
      hasCfClearance: cookies.some((c) => c.name === 'cf_clearance'),
      solveTimeMs,
    });

    return {
      cookies,
      headers: capturedHeaders || {},
      userAgent,
      url,
      title: finalTitle,
      solveTimeMs,
    };
  } finally {
    await release();
  }
};

/**
 * Fetch full HTML of a Cloudflare-protected page.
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
