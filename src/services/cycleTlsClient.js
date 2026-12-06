/**
 * CycleTLS wrapper — kirim request HTTP dengan TLS fingerprint yang cocok
 * dengan yang dipakai browser saat bypass, sehingga Cloudflare tidak
 * challenge lagi meskipun request datang dari server (bukan browser).
 *
 * JA3 diambil dari Chrome 120 (match dengan user-agent yang umum dipakai
 * puppeteer-real-browser).
 */
import initCycleTLS from 'cycletls';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

// Chrome 120 JA3 fingerprint
const CHROME_JA3 =
  '772,4865-4866-4867-49195-49199-49196-49200-52393-52392-49171-49172-156-157-47-53,0-23-65281-10-11-35-16-5-13-18-51-45-43-27-17513,29-23-24,0';

let cycleTlsInstance = null;
let initPromise = null;

const getInstance = async () => {
  if (cycleTlsInstance) return cycleTlsInstance;
  if (initPromise) return initPromise;

  initPromise = initCycleTLS()
    .then((instance) => {
      cycleTlsInstance = instance;
      initPromise = null;
      logger.info('CycleTLS instance ready');
      return instance;
    })
    .catch((err) => {
      initPromise = null;
      throw err;
    });

  return initPromise;
};

/**
 * Make an HTTP request using the browser's TLS fingerprint + session cookies/headers.
 *
 * @param {string} url
 * @param {object} opts
 * @param {Array<{name: string, value: string}>} opts.cookies
 * @param {Record<string, string>} [opts.headers]
 * @param {string} [opts.userAgent]
 * @param {'get'|'post'|'put'|'delete'|'patch'} [opts.method]
 * @param {string|object} [opts.body]
 * @param {string} [opts.ja3]
 * @returns {Promise<{ status: number, body: string, headers: object }>}
 */
export const fetchWithSession = async (url, {
  cookies = [],
  headers = {},
  userAgent,
  method = 'get',
  body = '',
  ja3 = CHROME_JA3,
} = {}) => {
  const cycleTLS = await getInstance();

  const cookieHeader = cookies
    .filter((c) => c.name && c.value !== undefined)
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');

  const mergedHeaders = {
    ...headers,
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
  };

  // Remove headers cycletls will set itself
  delete mergedHeaders['content-length'];
  delete mergedHeaders[':authority'];
  delete mergedHeaders[':method'];
  delete mergedHeaders[':path'];
  delete mergedHeaders[':scheme'];

  const options = {
    ja3,
    ...(userAgent ? { userAgent } : {}),
    headers: mergedHeaders,
    body: typeof body === 'object' ? JSON.stringify(body) : body,
  };

  let response;
  try {
    response = await cycleTLS(url, options, method);
  } catch (err) {
    throw new AppError(
      `CycleTLS request to ${url} failed: ${err.message}`,
      502,
      'CYCLETLS_REQUEST_FAILED'
    );
  }

  logger.info('CycleTLS request complete', { url, status: response.status });

  return {
    status: response.status,
    body: response.body,
    headers: response.headers || {},
  };
};

export const exitCycleTLS = async () => {
  if (cycleTlsInstance) {
    await cycleTlsInstance.exit().catch(() => {});
    cycleTlsInstance = null;
  }
};
