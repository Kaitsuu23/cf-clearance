import { getWafSession, getPageSource } from '../services/bypassService.js';
import { fetchWithSession } from '../services/cycleTlsClient.js';
import { invalidateSession, listSessions } from '../services/sessionCache.js';
import { getStats } from '../utils/browserPool.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

/**
 * POST /api/waf-session
 * Body: { url, timeoutMs?, force? }
 *
 * force: true → bypass ulang meski ada cache (jarang dipakai manual,
 *               biasanya otomatis lewat /api/fetch saat 403)
 */
export const handleWafSession = asyncHandler(async (req, res) => {
  const { url, timeoutMs, force } = req.body;
  const data = await getWafSession(url, {
    ...(timeoutMs ? { timeoutMs } : {}),
    force: force === true,
  });
  return sendSuccess(res, data);
});

/**
 * POST /api/source
 * Body: { url, timeoutMs? }
 */
export const handleSource = asyncHandler(async (req, res) => {
  const { url, timeoutMs } = req.body;
  const data = await getPageSource(url, timeoutMs ? { timeoutMs } : {});
  return sendSuccess(res, data);
});

/**
 * POST /api/fetch
 * Body: { url, cookies?, headers?, userAgent?, method?, body?, ja3?, autoSession? }
 *
 * autoSession: true (default) → ambil session dari cache otomatis.
 *   - Kalau cache ada: pakai langsung (cookies/headers dari body diabaikan)
 *   - Kalau cache tidak ada: bypass dulu, lalu fetch
 *   - Kalau hasil fetch 403: invalidate cache, bypass ulang, retry sekali
 *
 * autoSession: false → pakai cookies/headers dari body (manual, behaviour lama)
 */
export const handleFetch = asyncHandler(async (req, res) => {
  const {
    url,
    cookies: manualCookies,
    headers: manualHeaders,
    userAgent: manualUa,
    method,
    body,
    ja3,
    autoSession = true,
  } = req.body;

  if (!autoSession) {
    // Mode manual — pakai cookies dari body langsung
    const data = await fetchWithSession(url, {
      cookies: manualCookies || [],
      headers: manualHeaders,
      userAgent: manualUa,
      method,
      body,
      ja3,
    });
    return sendSuccess(res, data);
  }

  // Mode autoSession — ambil/buat session dari cache, retry otomatis kalau 403
  const doFetch = async (session) =>
    fetchWithSession(url, {
      cookies: session.cookies,
      // headers dari bypass session TIDAK di-pass — buildCfHeaders di cycleTlsClient
      // sudah generate headers yang benar dari userAgent. capturedHeaders dari CDP
      // sering mengandung sec-fetch-site/referer yang tidak cocok untuk subsequent requests.
      userAgent: session.userAgent,
      method,
      body,
      ja3,
    });

  // Dapat session (dari cache atau bypass baru)
  let session = await getWafSession(url);

  let result = await doFetch(session);
  let retried = false;

  // 403 / 0 = session expired / invalid / connection reset — invalidate dan bypass ulang sekali
  if (result.status === 403 || result.status === 0) {
    invalidateSession(url);
    session = await getWafSession(url, { force: true });
    result = await doFetch(session);
    retried = true;
  }

  return sendSuccess(res, {
    ...result,
    sessionId: session.sessionId || null,
    fromCache: session.fromCache ?? false,
    retried,
  });
});

/**
 * DELETE /api/session
 * Body: { url }
 * Invalidate cache session untuk origin tertentu.
 */
export const handleInvalidateSession = asyncHandler(async (req, res) => {
  const { url } = req.body;
  invalidateSession(url);
  return sendSuccess(res, { invalidated: new URL(url).origin });
});

/**
 * GET /api/status
 * Browser pool stats + daftar active sessions.
 */
export const handleStatus = asyncHandler(async (_req, res) => {
  return sendSuccess(res, {
    browser: getStats(),
    sessions: listSessions(),
  });
});
