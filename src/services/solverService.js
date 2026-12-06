import { env } from '../config/env.js';
import { postSolverTask } from './httpClient.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

export const SOLVER_TYPES = new Set(['turnstile-min', 'turnstile-max', 'waf-session', 'source']);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Creates a solving task on the upstream solver API.
 *
 * @param {object} params
 * @param {string} params.url - target website URL
 * @param {string} params.type - solver mode (turnstile-min | turnstile-max | waf-session | source)
 * @param {string} [params.sitekey] - required for turnstile-min
 * @returns {Promise<object>} upstream createTask response ({ jobId, ... })
 */
export const createTask = async ({ url, type, sitekey = null }) => {
  if (!SOLVER_TYPES.has(type)) {
    throw new AppError(
      `Invalid solver type "${type}". Valid types: ${[...SOLVER_TYPES].join(', ')}`,
      400,
      'INVALID_SOLVER_TYPE'
    );
  }

  if (type === 'turnstile-min' && !sitekey) {
    throw new AppError(
      'Solver type "turnstile-min" requires a "sitekey".',
      400,
      'MISSING_SITEKEY'
    );
  }

  const payload = { url, type };
  if (sitekey) {
    payload.sitekey = sitekey;
  }

  const body = await postSolverTask('/api/createTask', payload);

  if (body.success === false) {
    throw new AppError(
      body.message || 'Solver API rejected the task.',
      400,
      body.errorCode || 'TASK_REJECTED',
      { jobId: body.jobId }
    );
  }

  if (!body.jobId) {
    throw new AppError(
      'Solver API did not return a jobId.',
      502,
      'INVALID_SOLVER_RESPONSE',
      { upstreamBody: body }
    );
  }

  logger.info('Created solver task', { jobId: body.jobId, type });
  return body;
};

/**
 * Fetches the current state of a task by jobId.
 *
 * @param {string} jobId
 * @returns {Promise<object>} upstream getResult response
 */
export const getResult = async (jobId) => {
  const body = await postSolverTask('/api/getResult', { jobId });

  if (body.errorCode === 'IP_BANNED') {
    throw new AppError(body.message || 'Solver API has banned this server IP.', 403, 'SOLVER_IP_BANNED');
  }

  return body;
};

/**
 * Solves a Cloudflare WAF session: creates a "waf-session" task and polls
 * getResult until the solution (cookies + headers) is ready.
 *
 * @param {string} url - target website behind Cloudflare
 * @returns {Promise<object>} final result containing solution.cookies & solution.headers
 */
export const solveWafSession = async (url) => {
  return solveWithPolling({ url, type: 'waf-session' });
};

/**
 * Fetches the page HTML of a Cloudflare-protected site using the "source"
 * solver mode. The bypass happens on the solver server, so the returned
 * HTML is fetched from the solver's own IP.
 *
 * @param {string} url - target website behind Cloudflare
 * @returns {Promise<object>} final result containing solution.token (page HTML)
 */
export const solveSource = async (url) => {
  return solveWithPolling({ url, type: 'source' });
};

/**
 * Shared helper: creates a solver task and polls getResult until ready.
 *
 * @param {object} params - { url, type, sitekey? }
 * @returns {Promise<object>} final result (jobId merged in)
 */
const solveWithPolling = async ({ url, type, sitekey = null }) => {
  const created = await createTask({ url, type, sitekey });
  const jobId = created.jobId;

  const deadline = Date.now() + env.solverMaxWaitMs;
  const startedAt = Date.now();

  while (Date.now() < deadline) {
    await sleep(env.solverPollIntervalMs);

    let result;
    try {
      result = await getResult(jobId);
    } catch (error) {
      logger.warn('getResult poll failed; retrying', { jobId, reason: error.message });
      continue;
    }

    if (result.success === true && result.status === 'ready') {
      logger.info('Solver task completed', { jobId, type, solveTime: result.solveTime });
      return { jobId, ...result, waitedMs: Date.now() - startedAt };
    }

    if (result.success === false && (result.status === 'failed' || result.errorCode)) {
      throw new AppError(
        result.message || 'Solver failed to solve the task.',
        502,
        result.errorCode || 'SOLVE_FAILED',
        { jobId, status: result.status }
      );
    }

    // still processing — keep polling
  }

  throw new AppError(
    `Solver did not finish within ${env.solverMaxWaitMs}ms (jobId: ${jobId}).`,
    504,
    'SOLVE_TIMEOUT',
    { jobId }
  );
};
