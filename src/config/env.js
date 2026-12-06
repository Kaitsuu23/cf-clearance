import dotenv from 'dotenv';

dotenv.config();

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const env = {
  port: parsePositiveInt(process.env.PORT, 3001),
  nodeEnv: process.env.NODE_ENV || 'development',
  appName: process.env.APP_NAME || 'cf-clearance-api',

  // Rate limiter — general (semua endpoint)
  rateLimitWindowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60000),
  rateLimitMax: parsePositiveInt(process.env.RATE_LIMIT_MAX, 200),

  // Rate limiter — browser bypass (/api/waf-session, /api/source) — lebih ketat
  bypassRateLimitWindowMs: parsePositiveInt(process.env.BYPASS_RATE_LIMIT_WINDOW_MS, 60000),
  bypassRateLimitMax: parsePositiveInt(process.env.BYPASS_RATE_LIMIT_MAX, 10),

  corsOrigin: process.env.CORS_ORIGIN || '*',

  // Local bypass (puppeteer-real-browser)
  bypassTimeoutMs: parsePositiveInt(process.env.BYPASS_TIMEOUT_MS, 60000),
  challengeSettleMs: parsePositiveInt(process.env.CHALLENGE_SETTLE_MS, 3000),
  browserMaxContexts: parsePositiveInt(process.env.BROWSER_MAX_CONTEXTS, 3),

  // Session cache — TTL default 30 menit (cf_clearance default per Cloudflare docs)
  // https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/challenge-passage/
  sessionTtlMs: parsePositiveInt(process.env.SESSION_TTL_MS, 30 * 60 * 1000),
};
