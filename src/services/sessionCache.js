/**
 * In-memory session cache per origin (domain).
 *
 * Key   : origin URL (e.g. "https://01.apkomik.com")
 * Value : { cookies, headers, userAgent, cachedAt, expiresAt }
 *
 * Session di-invalidate otomatis saat:
 *  1. TTL habis (default 90 menit)
 *  2. Caller explicit invalidate (misal setelah dapat 403 dari /api/fetch)
 */
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const store = new Map(); // origin -> session entry

const getOrigin = (url) => new URL(url).origin;

/**
 * Simpan session ke cache.
 * @param {string} url  - URL target (hanya origin-nya yang dipakai sebagai key)
 * @param {{ cookies, headers, userAgent, title, solveTimeMs }} session
 */
export const setSession = (url, session) => {
  const origin = getOrigin(url);
  const now = Date.now();
  const entry = {
    ...session,
    origin,
    cachedAt: now,
    expiresAt: now + env.sessionTtlMs,
  };
  store.set(origin, entry);
  logger.info('Session cached', {
    origin,
    cookieCount: session.cookies?.length,
    expiresIn: `${Math.round(env.sessionTtlMs / 60000)}m`,
  });
  return entry;
};

/**
 * Ambil session dari cache jika masih valid.
 * @param {string} url
 * @returns {object|null}
 */
export const getSession = (url) => {
  const origin = getOrigin(url);
  const entry = store.get(origin);
  if (!entry) return null;

  if (Date.now() > entry.expiresAt) {
    store.delete(origin);
    logger.info('Session expired, removed from cache', { origin });
    return null;
  }

  const ageMs = Date.now() - entry.cachedAt;
  logger.info('Session cache hit', {
    origin,
    ageMs,
    remainingMs: entry.expiresAt - Date.now(),
  });
  return entry;
};

/**
 * Hapus session dari cache (misal setelah dapat 403).
 * @param {string} url
 */
export const invalidateSession = (url) => {
  const origin = getOrigin(url);
  const had = store.has(origin);
  store.delete(origin);
  if (had) logger.info('Session invalidated', { origin });
};

/**
 * List semua session yang aktif (untuk endpoint /api/status).
 */
export const listSessions = () => {
  const now = Date.now();
  const result = [];
  for (const [origin, entry] of store.entries()) {
    if (now > entry.expiresAt) {
      store.delete(origin);
      continue;
    }
    result.push({
      origin,
      cachedAt: new Date(entry.cachedAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
      remainingMs: entry.expiresAt - now,
      cookieCount: entry.cookies?.length ?? 0,
      hasCfClearance: entry.cookies?.some((c) => c.name === 'cf_clearance') ?? false,
    });
  }
  return result;
};

/**
 * Hapus semua session (untuk testing).
 */
export const clearAllSessions = () => {
  const count = store.size;
  store.clear();
  logger.info('All sessions cleared', { count });
};
