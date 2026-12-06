import * as cheerio from 'cheerio';
import { cache } from '../config/cache.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { fetchPublicResource } from './httpClient.js';

const CACHE_KEYS = {
  HTML: 'raw:home_html',
  HOME: 'data:home',
  DOCS: 'data:docs',
  INFO: 'data:info'
};

const cleanText = (value) => {
  if (!value) return '';
  return value.replace(/\s+/g, ' ').trim();
};

const loadPageCheerio = async (refresh = false) => {
  if (!refresh) {
    const cachedHtml = cache.get(CACHE_KEYS.HTML);
    if (cachedHtml) {
      return cheerio.load(cachedHtml);
    }
  }

  const html = await fetchPublicResource('/');
  if (typeof html !== 'string' || !html.trim()) {
    throw new AppError(
      'Target website returned an empty or non-HTML response.',
      502,
      'INVALID_UPSTREAM_RESPONSE'
    );
  }

  cache.set(CACHE_KEYS.HTML, html);
  return cheerio.load(html);
};

const parseSolverModes = ($) => {
  const modes = [];
  const docHeading = $('h3')
    .filter((_i, el) => cleanText($(el).text()).toLowerCase().includes('available solver modes'))
    .first();

  if (docHeading.length > 0) {
    docHeading
      .parent()
      .children('div')
      .each((_i, el) => {
        const rawTitle = cleanText($(el).find('h4').first().text());
        const description = cleanText($(el).find('p').first().text());
        if (rawTitle) {
          const name = rawTitle.replace(/^\d+\.\s*/, '').trim();
          modes.push({
            name,
            description: description || null
          });
        }
      });
  }

  return modes;
};

const parseOptionLabel = (optionText) => {
  const match = cleanText(optionText).match(/^(GET|POST|PUT|DELETE|PATCH)\s+(\S+)\s*-\s*(.+)$/i);
  if (!match) {
    return { method: null, path: null, summary: cleanText(optionText) };
  }
  return {
    method: match[1].toUpperCase(),
    path: match[2],
    summary: match[3].trim()
  };
};

const extractParametersFromForm = ($, formSelector) => {
  const params = [];
  $(`${formSelector} .form-group`).each((_i, group) => {
    const labelEl = $(group).find('.form-label').first();
    const labelText = cleanText(labelEl.text()).replace('*', '').trim();
    const required = labelEl.find('span').text().includes('*');
    const input = $(group).find('input, select').first();
    const id = input.attr('id') || null;
    const placeholder = input.attr('placeholder') || null;
    const tag = input.prop('tagName')?.toLowerCase() || 'input';

    const param = {
      name: id || labelText.toLowerCase().replace(/\s+/g, '_'),
      label: labelText,
      type: tag === 'select' ? 'enum' : 'string',
      required
    };

    if (placeholder) {
      param.example = placeholder;
    }

    if (tag === 'select') {
      param.options = input
        .find('option')
        .map((_idx, opt) => ({
          value: $(opt).attr('value') || null,
          label: cleanText($(opt).text())
        }))
        .get();
    }

    params.push(param);
  });

  return params;
};

const parseResponseExamples = ($) => {
  const examples = [];

  $('.response-grid .response-card').each((_i, card) => {
    const title = cleanText($(card).find('.response-title').text());
    const rawJson = $(card).find('.response-json').text().trim();

    let parsedBody = rawJson;
    try {
      parsedBody = JSON.parse(rawJson);
    } catch {
      // Keep raw string if snippet is not strict JSON
    }

    examples.push({
      type: title || null,
      body: parsedBody
    });
  });

  return examples;
};

/**
 * Scrapes homepage summary, service overview, and available features.
 */
export const getHomeData = async (refresh = false) => {
  if (!refresh) {
    const cached = cache.get(CACHE_KEYS.HOME);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const $ = await loadPageCheerio(refresh);

  const title = cleanText($('title').text()) || null;
  const description = cleanText($('meta[name="description"]').attr('content')) || null;
  const brand = cleanText($('header .logo').text()) || null;
  const author = cleanText($('meta[name="author"]').attr('content')) || null;
  const statusText = cleanText($('header .status-badge').text()) || null;
  const features = parseSolverModes($);

  const result = {
    title,
    description,
    service: {
      name: brand,
      author,
      status: statusText,
      url: env.targetUrl
    },
    features,
    scrapedAt: new Date().toISOString()
  };

  cache.set(CACHE_KEYS.HOME, result);
  logger.info('Scraped home data from target website');
  return { ...result, cached: false };
};

/**
 * Scrapes public API documentation: endpoints, HTTP methods, parameters, descriptions, and response examples.
 */
export const getDocsData = async (refresh = false) => {
  if (!refresh) {
    const cached = cache.get(CACHE_KEYS.DOCS);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const $ = await loadPageCheerio(refresh);
  const endpoints = [];

  const createParams = extractParametersFromForm($, '#createForm');
  const getResultParams = extractParametersFromForm($, '#getResultForm');
  const defaultEndpointDescription = cleanText($('#endpointInfo p').first().text()) || null;

  $('#endpointSelect option').each((_i, opt) => {
    const key = $(opt).attr('value') || '';
    const parsed = parseOptionLabel($(opt).text());

    if (key === 'createTask') {
      endpoints.push({
        method: parsed.method || 'POST',
        path: parsed.path || '/api/createTask',
        summary: parsed.summary,
        description: defaultEndpointDescription,
        parameters: createParams
      });
    } else if (key === 'getResult') {
      endpoints.push({
        method: parsed.method || 'POST',
        path: parsed.path || '/api/getResult',
        summary: parsed.summary,
        description: 'Fetch the result of a previously created task using the jobId.',
        parameters: getResultParams
      });
    } else if (parsed.path) {
      endpoints.push({
        method: parsed.method,
        path: parsed.path,
        summary: parsed.summary,
        description: null,
        parameters: []
      });
    }
  });

  // Include public /api/stats endpoint if referenced in page script
  const pageHtml = $.html();
  if (pageHtml.includes("fetch('/api/stats')")) {
    endpoints.push({
      method: 'GET',
      path: '/api/stats',
      summary: 'Get Public Server Stats',
      description: 'Publicly polled by the homepage dashboard to display uptime, queueSize, totalSolved, and bannedIPs.',
      parameters: []
    });
  }

  const responseExamples = parseResponseExamples($);
  const solverModes = parseSolverModes($);

  const result = {
    baseUrl: env.targetUrl,
    endpoints,
    solverModes,
    responseExamples,
    scrapedAt: new Date().toISOString()
  };

  cache.set(CACHE_KEYS.DOCS, result);
  logger.info('Scraped docs data from target website');
  return { ...result, cached: false };
};

/**
 * Scrapes service identity, version (if published), and published status.
 */
export const getInfoData = async (refresh = false) => {
  if (!refresh) {
    const cached = cache.get(CACHE_KEYS.INFO);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const $ = await loadPageCheerio(refresh);

  const serviceName = cleanText($('header .logo').text()) || cleanText($('title').text()) || null;
  const status = cleanText($('header .status-badge').text()) || null;
  const developer = cleanText($('meta[name="author"]').attr('content')) || null;

  // Check if a version meta tag or explicit version badge exists; do not fabricate if absent
  const metaVersion = cleanText($('meta[name="version"]').attr('content')) || null;
  const version = metaVersion || null;

  const supportedBy = $('footer .footer-supported span[class^="team-"]')
    .map((_i, el) => cleanText($(el).text()))
    .get();

  let liveStats = null;
  try {
    const stats = await fetchPublicResource('/api/stats');
    if (stats && typeof stats === 'object') {
      liveStats = stats;
    }
  } catch (err) {
    logger.warn('Optional /api/stats fetch failed; continuing with HTML info only', {
      reason: err.message
    });
  }

  const result = {
    serviceName,
    version,
    status,
    developer,
    supportedBy,
    liveStats,
    scrapedAt: new Date().toISOString()
  };

  cache.set(CACHE_KEYS.INFO, result);
  logger.info('Scraped service info from target website');
  return { ...result, cached: false };
};
