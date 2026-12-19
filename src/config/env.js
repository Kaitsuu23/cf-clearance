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

  // Solver tuning
  // Block resource berat (image/media/font) saat load page — mempercepat
  // navigasi bypass & turnstile secara signifikan. Set "false" untuk matikan.
  blockResources: process.env.BLOCK_RESOURCES !== 'false',
  // Interval polling untuk menunggu cf_clearance / token turnstile.
  solverPollMs: parsePositiveInt(process.env.SOLVER_POLL_MS, 250),
  // Isolasi cookie antar request via BrowserContext incognito terpisah.
  // Set "false" untuk fallback ke default context (perilaku lama).
  isolateContexts: process.env.ISOLATE_CONTEXTS !== 'false',

  // Session cache — TTL default 28 menit
  // (cookie cf_clearance default 30 menit; sisakan 2 menit buffer)
  sessionTtlMs: parsePositiveInt(process.env.SESSION_TTL_MS, 28 * 60 * 1000),
};
