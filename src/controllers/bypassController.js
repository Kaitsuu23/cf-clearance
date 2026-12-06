import { getWafSession, getPageSource } from '../services/bypassService.js';
import { fetchWithSession } from '../services/cycleTlsClient.js';
import { getStats } from '../utils/browserPool.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

/**
 * POST /api/waf-session
 * Body: { url, timeoutMs? }
 * Returns cookies + headers bound to this server's IP. Use with /api/fetch.
 */
export const handleWafSession = asyncHandler(async (req, res) => {
  const { url, timeoutMs } = req.body;
  const data = await getWafSession(url, timeoutMs ? { timeoutMs } : {});
  return sendSuccess(res, data);
});

/**
 * POST /api/source
 * Body: { url, timeoutMs? }
 * Returns full HTML after bypass, plus the session cookies.
 */
export const handleSource = asyncHandler(async (req, res) => {
  const { url, timeoutMs } = req.body;
  const data = await getPageSource(url, timeoutMs ? { timeoutMs } : {});
  return sendSuccess(res, data);
});

/**
 * POST /api/fetch
 * Body: { url, cookies, headers?, userAgent?, method?, body?, ja3? }
 * Sends a follow-up request using CycleTLS (Chrome TLS fingerprint) with the
 * session cookies obtained from /api/waf-session.
 */
export const handleFetch = asyncHandler(async (req, res) => {
  const { url, cookies, headers, userAgent, method, body, ja3 } = req.body;
  const data = await fetchWithSession(url, { cookies, headers, userAgent, method, body, ja3 });
  return sendSuccess(res, data);
});

/**
 * GET /api/status
 * Returns browser pool stats.
 */
export const handleStatus = asyncHandler(async (_req, res) => {
  return sendSuccess(res, getStats());
});
