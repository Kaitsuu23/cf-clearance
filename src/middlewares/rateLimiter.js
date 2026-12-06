import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

const makeHandler = (res) =>
  res.status(429).json({
    success: false,
    source: env.appName,
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests. Please try again later.',
    },
  });

/**
 * General limiter — semua endpoint /api/*
 * Default 200 req/menit, cukup longgar untuk /api/fetch yang pakai cache.
 */
export const apiRateLimiter = rateLimit({
  windowMs: env.rateLimitWindowMs,
  max: env.rateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => makeHandler(res),
});

/**
 * Bypass limiter — khusus endpoint yang spawn browser (/api/waf-session, /api/source).
 * Dibatasi ketat karena tiap request makan ~15-20 detik CPU + RAM.
 * Default 10 req/menit per IP.
 */
export const bypassRateLimiter = rateLimit({
  windowMs: env.bypassRateLimitWindowMs,
  max: env.bypassRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) =>
    res.status(429).json({
      success: false,
      source: env.appName,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: `Browser bypass is limited to ${env.bypassRateLimitMax} requests per ${env.bypassRateLimitWindowMs / 60000} minute(s). Use /api/fetch with autoSession for subsequent requests.`,
      },
    }),
});
