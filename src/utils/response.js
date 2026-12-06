import { env } from '../config/env.js';

/**
 * Sends a standardized success JSON response.
 * @param {import('express').Response} res
 * @param {unknown} data
 * @param {number} [statusCode=200]
 */
export const sendSuccess = (res, data, statusCode = 200) => {
  return res.status(statusCode).json({
    success: true,
    source: env.sourceName,
    data
  });
};

/**
 * Sends a standardized error JSON response.
 * @param {import('express').Response} res
 * @param {number} statusCode
 * @param {string} code
 * @param {string} message
 * @param {unknown} [details]
 */
export const sendError = (res, statusCode, code, message, details = null) => {
  const payload = {
    success: false,
    source: env.sourceName,
    error: {
      code,
      message
    }
  };

  if (details !== null && details !== undefined) {
    payload.error.details = details;
  }

  return res.status(statusCode).json(payload);
};
