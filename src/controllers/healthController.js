import { cache } from '../config/cache.js';
import { env } from '../config/env.js';
import { sendSuccess } from '../utils/response.js';

export const getHealth = (_req, res) => {
  const cacheStats = cache.getStats();

  return sendSuccess(res, {
    status: 'ok',
    environment: env.nodeEnv,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    cache: {
      keys: cache.keys().length,
      hits: cacheStats.hits,
      misses: cacheStats.misses
    }
  });
};
