import axios from 'axios';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

const httpClient = axios.create({
  baseURL: env.targetUrl,
  timeout: env.requestTimeoutMs,
  headers: {
    'User-Agent': 'cap-jhx-public-scraper-api/1.0 (+https://cap.jhx.my.id)',
    Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9,id;q=0.8'
  },
  validateStatus: () => true
});

const CHALLENGE_MARKERS = [
  'cf-browser-verification',
  'cf_chl_opt',
  'Attention Required! | Cloudflare',
  'Just a moment...',
  'g-recaptcha',
  'h-captcha'
];

const hasChallengeOrRestriction = (body) => {
  if (typeof body !== 'string') return false;
  const lower = body.toLowerCase();
  return CHALLENGE_MARKERS.some((marker) => lower.includes(marker.toLowerCase()));
};

/**
 * Fetches a public resource from the target website using standard HTTP GET.
 * Does NOT attempt to bypass CAPTCHAs, Cloudflare challenges, or auth gates.
 *
 * @param {string} path
 * @returns {Promise<string | object>}
 */
export const fetchPublicResource = async (path = '/') => {
  try {
    const response = await httpClient.get(path);

    if (response.status === 401 || response.status === 403) {
      throw new AppError(
        `Access to ${env.targetUrl}${path} is restricted (HTTP ${response.status}).`,
        502,
        'ACCESS_RESTRICTED',
        { upstreamStatus: response.status }
      );
    }

    if (response.status === 429) {
      throw new AppError(
        `Target website ${env.targetUrl} is rate-limiting requests (HTTP 429).`,
        502,
        'UPSTREAM_RATE_LIMITED',
        { upstreamStatus: response.status }
      );
    }

    if (response.status >= 400) {
      throw new AppError(
        `Target website returned HTTP ${response.status} for ${path}.`,
        502,
        'UPSTREAM_HTTP_ERROR',
        { upstreamStatus: response.status }
      );
    }

    if (typeof response.data === 'string' && hasChallengeOrRestriction(response.data)) {
      throw new AppError(
        `Target page ${env.targetUrl}${path} returned a security challenge or CAPTCHA gate and cannot be scraped.`,
        502,
        'CHALLENGE_DETECTED'
      );
    }

    return response.data;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }

    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      throw new AppError(
        `Request to ${env.targetUrl}${path} timed out after ${env.requestTimeoutMs}ms.`,
        504,
        'UPSTREAM_TIMEOUT'
      );
    }

    if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED' || error.code === 'EAI_AGAIN') {
      throw new AppError(
        `Unable to reach ${env.targetUrl}${path} (${error.code}).`,
        502,
        'UPSTREAM_UNREACHABLE',
        { networkCode: error.code }
      );
    }

    throw new AppError(
      `Failed to fetch ${env.targetUrl}${path}: ${error.message}`,
      502,
      'UPSTREAM_FETCH_FAILED'
    );
  }
};

const solverClient = axios.create({
  baseURL: env.solverApiUrl,
  timeout: env.requestTimeoutMs,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json'
  },
  validateStatus: () => true
});

/**
 * Posts a JSON payload to the upstream solver API (createTask / getResult).
 *
 * @param {string} path - e.g. '/api/createTask'
 * @param {object} payload
 * @returns {Promise<object>} parsed response body
 */
export const postSolverTask = async (path, payload) => {
  let response;
  try {
    response = await solverClient.post(path, payload);
  } catch (error) {
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      throw new AppError(
        `Solver API request to ${env.solverApiUrl}${path} timed out after ${env.requestTimeoutMs}ms.`,
        504,
        'SOLVER_TIMEOUT'
      );
    }

    if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED' || error.code === 'EAI_AGAIN') {
      throw new AppError(
        `Unable to reach solver API ${env.solverApiUrl} (${error.code}).`,
        502,
        'SOLVER_UNREACHABLE',
        { networkCode: error.code }
      );
    }

    throw new AppError(
      `Failed to call solver API ${env.solverApiUrl}${path}: ${error.message}`,
      502,
      'SOLVER_REQUEST_FAILED'
    );
  }

  const body = response.data;

  if (body && typeof body === 'object' && body.errorCode === 'IP_BANNED') {
    throw new AppError(
      body.message || 'Solver API has banned this server IP.',
      403,
      'SOLVER_IP_BANNED'
    );
  }

  if (response.status >= 400) {
    throw new AppError(
      `Solver API returned HTTP ${response.status} for ${path}.`,
      response.status === 429 ? 429 : 502,
      'SOLVER_HTTP_ERROR',
      { upstreamStatus: response.status, upstreamBody: body }
    );
  }

  if (!body || typeof body !== 'object') {
    throw new AppError(
      `Solver API returned a non-JSON response for ${path}.`,
      502,
      'INVALID_SOLVER_RESPONSE'
    );
  }

  return body;
};
