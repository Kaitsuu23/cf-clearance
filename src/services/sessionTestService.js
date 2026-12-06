import axios from 'axios';
import { AppError } from '../utils/AppError.js';

const CHALLENGE_MARKERS = [
  'cf-browser-verification',
  'cf_chl_opt',
  'Attention Required! | Cloudflare',
  'Just a moment...',
  'g-recaptcha',
  'h-captcha'
];

const isChallenge = (html) => {
  if (typeof html !== 'string') return false;
  const lower = html.toLowerCase();
  return CHALLENGE_MARKERS.some((marker) => lower.includes(marker.toLowerCase()));
};

const extractTitle = (html) => {
  if (typeof html !== 'string') return null;
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? match[1].replace(/\s+/g, ' ').trim() : null;
};

/**
 * Fetches a URL using the WAF session (cookies + headers) obtained from the
 * waf-session solver, and reports whether the Cloudflare challenge is bypassed.
 *
 * @param {object} params
 * @param {string} params.url - URL to test
 * @param {Array<{name: string, value: string}>} params.cookies
 * @param {Record<string, string>} [params.headers]
 * @returns {Promise<object>}
 */
export const testWafSession = async ({ url, cookies, headers = {} }) => {
  const cookieHeader = (cookies || [])
    .filter((c) => c && c.name && c.value !== undefined)
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');

  const requestHeaders = {
    Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    ...(headers || {})
  };

  if (cookieHeader) {
    requestHeaders.Cookie = cookieHeader;
  }

  let response;
  try {
    response = await axios.get(url, {
      headers: requestHeaders,
      timeout: 15000,
      maxRedirects: 5,
      validateStatus: () => true
    });
  } catch (error) {
    throw new AppError(
      `Failed to fetch ${url}: ${error.message}`,
      502,
      'TEST_FETCH_FAILED',
      { networkCode: error.code }
    );
  }

  const html = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
  const challenge = isChallenge(html);

  return {
    url,
    httpStatus: response.status,
    bypassed: response.status === 200 && !challenge,
    challengeDetected: challenge,
    title: extractTitle(html),
    htmlLength: html.length,
    htmlSnippet: html.slice(0, 500),
    cookieHeaderSent: cookieHeader || null
  };
};
