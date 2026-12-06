import { AppError } from './AppError.js';

/**
 * Validates optional query parameters for scraping endpoints.
 * Allowed query params:
 * - refresh: 'true' | 'false' (optional)
 */
export const validateScrapeQuery = (req, _res, next) => {
  const allowedKeys = new Set(['refresh']);
  const queryKeys = Object.keys(req.query);

  const unknownKeys = queryKeys.filter((key) => !allowedKeys.has(key));
  if (unknownKeys.length > 0) {
    return next(
      new AppError(
        `Invalid query parameter(s): ${unknownKeys.join(', ')}`,
        400,
        'VALIDATION_ERROR',
        { allowedParams: ['refresh'] }
      )
    );
  }

  if (req.query.refresh !== undefined) {
    const val = String(req.query.refresh).toLowerCase();
    if (val !== 'true' && val !== 'false') {
      return next(
        new AppError(
          'Query parameter "refresh" must be "true" or "false".',
          400,
          'VALIDATION_ERROR',
          { field: 'refresh', received: req.query.refresh }
        )
      );
    }
    req.shouldRefreshCache = val === 'true';
  } else {
    req.shouldRefreshCache = false;
  }

  return next();
};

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
 * Validates the body for POST /solver/createTask.
 * Required: url, type. sitekey required when type is "turnstile-min".
 */
export const validateCreateTask = (req, _res, next) => {
  try {
    const body = parseBody(req);

    const allowed = new Set(['url', 'type', 'sitekey']);
    const unknown = Object.keys(body).filter((key) => !allowed.has(key));
    if (unknown.length > 0) {
      throw new AppError(
        `Invalid body field(s): ${unknown.join(', ')}`,
        400,
        'VALIDATION_ERROR',
        { allowedFields: [...allowed] }
      );
    }

    if (!body.url || !isValidHttpUrl(body.url)) {
      throw new AppError('"url" must be a valid http(s) URL.', 400, 'VALIDATION_ERROR', {
        field: 'url'
      });
    }

    if (!body.type || typeof body.type !== 'string') {
      throw new AppError('"type" must be one of: turnstile-min, turnstile-max, waf-session, source', 400, 'VALIDATION_ERROR', {
        field: 'type'
      });
    }

    if (body.sitekey !== undefined && typeof body.sitekey !== 'string') {
      throw new AppError('"sitekey" must be a string.', 400, 'VALIDATION_ERROR', { field: 'sitekey' });
    }

    if (body.type === 'turnstile-min' && !body.sitekey) {
      throw new AppError('"sitekey" is required for solver type "turnstile-min".', 400, 'VALIDATION_ERROR', {
        field: 'sitekey'
      });
    }

    req.body = body;
    return next();
  } catch (error) {
    return next(error);
  }
};

/**
 * Validates the body for POST /solver/getResult.
 * Required: jobId (string).
 */
export const validateGetResult = (req, _res, next) => {
  try {
    const body = parseBody(req);

    const allowed = new Set(['jobId']);
    const unknown = Object.keys(body).filter((key) => !allowed.has(key));
    if (unknown.length > 0) {
      throw new AppError(
        `Invalid body field(s): ${unknown.join(', ')}`,
        400,
        'VALIDATION_ERROR',
        { allowedFields: [...allowed] }
      );
    }

    if (typeof body.jobId !== 'string' || !body.jobId.trim()) {
      throw new AppError('"jobId" must be a non-empty string.', 400, 'VALIDATION_ERROR', {
        field: 'jobId'
      });
    }

    req.body = body;
    return next();
  } catch (error) {
    return next(error);
  }
};

/**
 * Validates the body for POST /solver/waf-session.
 * Required: url (valid http(s) URL).
 */
export const validateWafSession = (req, _res, next) => {
  try {
    const body = parseBody(req);

    const allowed = new Set(['url']);
    const unknown = Object.keys(body).filter((key) => !allowed.has(key));
    if (unknown.length > 0) {
      throw new AppError(
        `Invalid body field(s): ${unknown.join(', ')}`,
        400,
        'VALIDATION_ERROR',
        { allowedFields: [...allowed] }
      );
    }

    if (!body.url || !isValidHttpUrl(body.url)) {
      throw new AppError('"url" must be a valid http(s) URL.', 400, 'VALIDATION_ERROR', {
        field: 'url'
      });
    }

    req.body = body;
    return next();
  } catch (error) {
    return next(error);
  }
};

/**
 * Validates the body for POST /api/test-session.
 * Required: url (valid http(s) URL), cookies (array of {name, value}).
 * Optional: headers (object of string -> string).
 */
export const validateTestSession = (req, _res, next) => {
  try {
    const body = parseBody(req);

    const allowed = new Set(['url', 'cookies', 'headers']);
    const unknown = Object.keys(body).filter((key) => !allowed.has(key));
    if (unknown.length > 0) {
      throw new AppError(
        `Invalid body field(s): ${unknown.join(', ')}`,
        400,
        'VALIDATION_ERROR',
        { allowedFields: [...allowed] }
      );
    }

    if (!body.url || !isValidHttpUrl(body.url)) {
      throw new AppError('"url" must be a valid http(s) URL.', 400, 'VALIDATION_ERROR', {
        field: 'url'
      });
    }

    if (!Array.isArray(body.cookies)) {
      throw new AppError('"cookies" must be an array of {name, value} objects.', 400, 'VALIDATION_ERROR', {
        field: 'cookies'
      });
    }

    for (const [index, cookie] of body.cookies.entries()) {
      if (
        !cookie ||
        typeof cookie !== 'object' ||
        typeof cookie.name !== 'string' ||
        !cookie.name ||
        typeof cookie.value !== 'string'
      ) {
        throw new AppError(
          `cookies[${index}] must be an object with string "name" and "value".`,
          400,
          'VALIDATION_ERROR',
          { field: `cookies[${index}]` }
        );
      }
    }

    if (body.headers !== undefined) {
      if (typeof body.headers !== 'object' || body.headers === null || Array.isArray(body.headers)) {
        throw new AppError('"headers" must be an object of header name -> value.', 400, 'VALIDATION_ERROR', {
          field: 'headers'
        });
      }
      for (const [key, value] of Object.entries(body.headers)) {
        if (typeof value !== 'string' && typeof value !== 'number') {
          throw new AppError(`headers["${key}"] must be a string.`, 400, 'VALIDATION_ERROR', {
            field: `headers["${key}"]`
          });
        }
      }
    }

    req.body = body;
    return next();
  } catch (error) {
    return next(error);
  }
};

/**
 * Validates the body for POST /solver/source.
 * Required: url (valid http(s) URL).
 */
export const validateSource = (req, _res, next) => {
  try {
    const body = parseBody(req);

    const allowed = new Set(['url']);
    const unknown = Object.keys(body).filter((key) => !allowed.has(key));
    if (unknown.length > 0) {
      throw new AppError(
        `Invalid body field(s): ${unknown.join(', ')}`,
        400,
        'VALIDATION_ERROR',
        { allowedFields: [...allowed] }
      );
    }

    if (!body.url || !isValidHttpUrl(body.url)) {
      throw new AppError('"url" must be a valid http(s) URL.', 400, 'VALIDATION_ERROR', {
        field: 'url'
      });
    }

    req.body = body;
    return next();
  } catch (error) {
    return next(error);
  }
};
