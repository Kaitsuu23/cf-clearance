import dotenv from 'dotenv';

dotenv.config();

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const env = {
  port: parsePositiveInt(process.env.PORT, 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  targetUrl: (process.env.TARGET_URL || 'https://cap.jhx.my.id').replace(/\/+$/, ''),
  solverApiUrl: (process.env.SOLVER_API_URL || process.env.TARGET_URL || 'https://cap.jhx.my.id').replace(/\/+$/, ''),
  sourceName: process.env.SOURCE_NAME || 'cap.jhx.my.id',
  requestTimeoutMs: parsePositiveInt(process.env.REQUEST_TIMEOUT_MS, 10000),
  solverPollIntervalMs: parsePositiveInt(process.env.SOLVER_POLL_INTERVAL_MS, 3000),
  solverMaxWaitMs: parsePositiveInt(process.env.SOLVER_MAX_WAIT_MS, 120000),
  cacheTtlSeconds: parsePositiveInt(process.env.CACHE_TTL_SECONDS, 300),
  rateLimitWindowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60000),
  rateLimitMax: parsePositiveInt(process.env.RATE_LIMIT_MAX, 60),
  corsOrigin: process.env.CORS_ORIGIN || '*'
};
