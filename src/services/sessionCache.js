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
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const store = new Map(); // origin -> session entry

const getOrigin = (url) => new URL(url).origin;

/**
 * Simpan session ke cache.
 * TTL diambil dari expires cookie cf_clearance kalau ada,
 * fallback ke env.sessionTtlMs (25 menit).
 *
 * @param {string} url
 * @param {{ cookies, headers, userAgent, title, solveTimeMs }} session
 */
export const setSession = (url, session) => {
  const origin = getOrigin(url);
  const now = Date.now();

  // Baca expires dari cf_clearance cookie — ini TTL paling akurat
  let expiresAt = now + env.sessionTtlMs;
  const cfCookie = session.cookies?.find((c) => c.name === 'cf_clearance');
  if (cfCookie?.expires && cfCookie.expires > 0) {
    // expires dari puppeteer dalam detik (Unix timestamp float)
    const cookieExpiresMs = cfCookie.expires * 1000;
    const cookieRemainingMs = cookieExpiresMs - now - 60_000; // 60s buffer

    if (cookieRemainingMs <= 0) {
      logger.warn('cf_clearance cookie already expired or expiring soon, not caching', { origin });
      return null;
    }

    // Pakai yang lebih kecil antara cookie expires dan SESSION_TTL_MS
    // Site bisa set expires tahunan — kita tidak ikut, max SESSION_TTL_MS
    expiresAt = now + Math.min(cookieRemainingMs, env.sessionTtlMs);
  }

  const sessionId = crypto.randomBytes(4).toString('hex');
  const entry = {
    ...session,
    sessionId,
    origin,
    cachedAt: now,
    expiresAt,
  };
  store.set(origin, entry);
  const ttlMin = Math.round((expiresAt - now) / 60000);
  logger.info('Session cached', {
    sessionId,
    origin,
    cookieCount: session.cookies?.length,
    ttlMin,
    source: cfCookie?.expires ? 'cookie.expires' : 'env.sessionTtlMs',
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
    logger.info('Session expired, removed from cache', { sessionId: entry.sessionId, origin });
    return null;
  }

  const ageMs = Date.now() - entry.cachedAt;
  logger.info('Session cache hit', {
    sessionId: entry.sessionId,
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
  const entry = store.get(origin);
  store.delete(origin);
  if (entry) logger.info('Session invalidated', { sessionId: entry.sessionId, origin });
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
      logger.info('Session expired, removed from cache', {
        sessionId: entry.sessionId,
        origin,
        source: 'listSessions',
      });
      continue;
    }
    result.push({
      sessionId: entry.sessionId,
      origin,
      cachedAt: new Date(entry.cachedAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
      remainingMs: entry.expiresAt - now,
      remainingMin: Math.round((entry.expiresAt - now) / 60000),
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
