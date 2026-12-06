import NodeCache from 'node-cache';
import { env } from './env.js';

/**
 * Shared in-memory cache instance for scraped payloads.
 */
export const cache = new NodeCache({
  stdTTL: env.cacheTtlSeconds,
  checkperiod: Math.max(30, Math.floor(env.cacheTtlSeconds / 2)),
  useClones: false
});
