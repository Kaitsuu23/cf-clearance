import { solveTurnstileMin, solveTurnstileMax } from '../services/turnstileService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

/**
 * POST /api/turnstile/min
 * Body: { url, sitekey, timeoutMs? }
 * Fast — inject minimal page, solve widget dengan sitekey eksplisit.
 * Token TTL ~300 detik — gunakan segera, JANGAN di-cache.
 */
export const handleTurnstileMin = asyncHandler(async (req, res) => {
  const { url, sitekey, timeoutMs } = req.body;
  const data = await solveTurnstileMin(url, sitekey, timeoutMs ? { timeoutMs } : {});
  return sendSuccess(res, data);
});

/**
 * POST /api/turnstile/max
 * Body: { url, timeoutMs? }
 * Accurate — buka full page, extract sitekey otomatis, tunggu widget solve.
 * Token TTL ~300 detik — gunakan segera, JANGAN di-cache.
 */
export const handleTurnstileMax = asyncHandler(async (req, res) => {
  const { url, timeoutMs } = req.body;
  const data = await solveTurnstileMax(url, timeoutMs ? { timeoutMs } : {});
  return sendSuccess(res, data);
});
