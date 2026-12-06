import { AppError } from './AppError.js';

const isValidHttpUrl = (value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const parseBody = (req) => {
  if (typeof req.body !== 'object' || req.body === null) {
    throw new AppError('Request body must be a JSON object.', 400, 'VALIDATION_ERROR');
  }
  return req.body;
};

/**
 * POST /api/waf-session and POST /api/source
 * Required: url. Optional: timeoutMs (5000–120000), force (boolean).
 */
export const validateBypassRequest = (req, _res, next) => {
  try {
    const body = parseBody(req);
    const allowed = new Set(['url', 'timeoutMs', 'force']);
    const unknown = Object.keys(body).filter((k) => !allowed.has(k));
    if (unknown.length > 0) {
      throw new AppError(`Unknown field(s): ${unknown.join(', ')}`, 400, 'VALIDATION_ERROR', {
        allowedFields: [...allowed],
      });
    }
    if (!body.url || !isValidHttpUrl(body.url)) {
      throw new AppError('"url" must be a valid http(s) URL.', 400, 'VALIDATION_ERROR', { field: 'url' });
    }
    if (body.timeoutMs !== undefined) {
      const t = Number(body.timeoutMs);
      if (!Number.isFinite(t) || t < 5000 || t > 120000) {
        throw new AppError('"timeoutMs" must be between 5000 and 120000.', 400, 'VALIDATION_ERROR', {
          field: 'timeoutMs',
        });
      }
    }
    if (body.force !== undefined && typeof body.force !== 'boolean') {
      throw new AppError('"force" must be a boolean.', 400, 'VALIDATION_ERROR', { field: 'force' });
    }
    req.body = body;
    return next();
  } catch (err) {
    return next(err);
  }
};

/**
 * POST /api/fetch
 * Required: url. Optional: cookies, headers, userAgent, method, body, ja3, autoSession.
 */
export const validateBypassFetch = (req, _res, next) => {
  try {
    const body = parseBody(req);
    const allowed = new Set(['url', 'cookies', 'headers', 'userAgent', 'method', 'body', 'ja3', 'autoSession']);
    const unknown = Object.keys(body).filter((k) => !allowed.has(k));
    if (unknown.length > 0) {
      throw new AppError(`Unknown field(s): ${unknown.join(', ')}`, 400, 'VALIDATION_ERROR', {
        allowedFields: [...allowed],
      });
    }
    if (!body.url || !isValidHttpUrl(body.url)) {
      throw new AppError('"url" must be a valid http(s) URL.', 400, 'VALIDATION_ERROR', { field: 'url' });
    }
    if (body.cookies !== undefined && !Array.isArray(body.cookies)) {
      throw new AppError('"cookies" must be an array.', 400, 'VALIDATION_ERROR', { field: 'cookies' });
    }
    if (body.method !== undefined) {
      const valid = ['get', 'post', 'put', 'delete', 'patch'];
      if (!valid.includes(String(body.method).toLowerCase())) {
        throw new AppError(`"method" must be one of: ${valid.join(', ')}`, 400, 'VALIDATION_ERROR', {
          field: 'method',
        });
      }
    }
    if (body.autoSession !== undefined && typeof body.autoSession !== 'boolean') {
      throw new AppError('"autoSession" must be a boolean.', 400, 'VALIDATION_ERROR', { field: 'autoSession' });
    }
    req.body = body;
    return next();
  } catch (err) {
    return next(err);
  }
};
