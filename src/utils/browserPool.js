/**
 * Browser pool — satu Chromium instance, tiap request dapat Page di
 * BrowserContext terisolasi sendiri.
 *
 * Isolasi antar request:
 *   - Tiap acquirePage() membuat BrowserContext incognito baru via
 *     browser.createBrowserContext(), lalu Page di dalamnya. Cookie,
 *     localStorage, cache, dan storage lain benar-benar terpisah antar
 *     request yang concurrent.
 *   - release() menutup context → seluruh storage (termasuk cf_clearance)
 *     langsung hilang. Tidak ada kebocoran session antar caller.
 *   - Fallback: kalau pembuatan context gagal (mis. environment tertentu),
 *     otomatis turun ke default context + page.deleteCookie() manual.
 *     Atur dengan env ISOLATE_CONTEXTS=false untuk selalu pakai fallback.
 *
 * Linux / VPS:
 *   - headless: false + disableXvfb: false → xvfb membuat virtual display
 *   - Pastikan xvfb terinstall: sudo apt-get install -y xvfb
 *   - single-process dihapus — tidak stabil di Linux multi-core
 */
import { connect } from 'puppeteer-real-browser';
import puppeteer from 'puppeteer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

let browserInstance = null;
let launchPromise = null;
let activePages = 0;

const isLinux = process.platform === 'linux';

// Tipe resource yang di-skip saat load page. Script/XHR/document tetap
// dimuat (wajib untuk challenge CF & widget Turnstile).
const BLOCKED_RESOURCE_TYPES = new Set(['image', 'media', 'font']);

// Host CF jangan pernah diblokir — challenge/turnstile butuh ini.
const CF_ALLOW_HOSTS = [
  /challenges\.cloudflare\.com/i,
  /cloudflareinsights\.com/i,
  /cloudflare\.com\/cdn-cgi/i,
];

const CHROME_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-blink-features=AutomationControlled',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--window-size=1280,720',
  // Linux-specific: GPU tidak tersedia di VPS headless
  ...(isLinux ? ['--disable-gpu', '--no-zygote'] : []),
];

const launchBrowser = async () => {
  const chromePath = process.env.CHROME_PATH || await puppeteer.executablePath();
  logger.info('Launching browser instance...', { platform: process.platform, chromePath });

  const { browser } = await connect({
    headless: false,        // WAJIB false — CF deteksi headless:true
    turnstile: true,        // auto-click Cloudflare Turnstile
    disableXvfb: !isLinux,  // Linux: xvfb aktif; Windows/Mac: tidak ada xvfb
    ignoreAllFlags: false,
    args: CHROME_ARGS,
    customConfig: {
      chromePath,
    },
    connectOption: {
      defaultViewport: { width: 1280, height: 720 },
    },
  });

  browser.on('disconnected', () => {
    logger.warn('Browser disconnected — will respawn on next request');
    browserInstance = null;
    launchPromise = null;
  });

  logger.info('Browser instance ready');
  return browser;
};

export const getBrowser = async () => {
  if (browserInstance) return browserInstance;
  if (launchPromise) return launchPromise;

  launchPromise = launchBrowser()
    .then((b) => {
      browserInstance = b;
      launchPromise = null;
      return b;
    })
    .catch((err) => {
      launchPromise = null;
      throw err;
    });

  return launchPromise;
};

/**
 * Intercept request dan abort resource berat (image/media/font).
 * Tujuan: navigasi bypass/turnstile jauh lebih cepat dan hemat bandwidth.
 * Script/XHR/document selalu di-continue agar challenge & widget tetap jalan.
 */
const installResourceBlocker = async (page) => {
  try {
    await page.setRequestInterception(true);
  } catch {
    return; // page lama / sudah di-handle — abaikan
  }

  page.on('request', (request) => {
    try {
      if (request.isInterceptResolutionHandled?.()) return;

      if (BLOCKED_RESOURCE_TYPES.has(request.resourceType())) {
        const url = request.url();
        const isCfHost = CF_ALLOW_HOSTS.some((re) => re.test(url));
        if (!isCfHost) {
          return request.abort('blockedbyclient').catch(() => {});
        }
      }
      return request.continue().catch(() => {});
    } catch {
      // request mungkin sudah di-handle/hilang — aman diabaikan
    }
  });
};

/**
 * Acquire a fresh Page yang terisolasi dari request lain.
 *
 * Default: BrowserContext incognito baru per request → cookie/storage
 * terpisah total antar caller concurrent. release() menutup context-nya.
 *
 * Fallback: kalau createBrowserContext gagal, pakai default context dan
 * bersihkan cookie manual (perilaku lama).
 *
 * @param {{ blockResources?: boolean, isolate?: boolean }} [opts]
 * @returns {Promise<{ page: import('puppeteer').Page, release: () => Promise<void>, isolated: boolean }>}
 *          MUST call release() when done.
 */
export const acquirePage = async ({
  blockResources = env.blockResources,
  isolate = env.isolateContexts,
} = {}) => {
  if (activePages >= env.browserMaxContexts) {
    const err = new Error(
      `Browser at capacity (${env.browserMaxContexts} concurrent pages). Try again shortly.`
    );
    err.code = 'BROWSER_AT_CAPACITY';
    err.statusCode = 503;
    throw err;
  }

  const browser = await getBrowser();
  activePages++;

  let context = null;
  let page = null;

  try {
    if (isolate) {
      try {
        context = await browser.createBrowserContext();
        page = await context.newPage();
      } catch (err) {
        logger.warn('Isolated context unavailable, falling back to default context', {
          error: err.message,
        });
        if (context) {
          await context.close().catch(() => {});
          context = null;
        }
        page = null;
      }
    }

    if (!page) {
      page = await browser.newPage();
      // Default context dibagi antar page → bersihkan cookie sisa request lain.
      try {
        const existingCookies = await page.cookies();
        if (existingCookies.length > 0) {
          await page.deleteCookie(...existingCookies);
        }
      } catch {
        // ignore — page masih fresh
      }
    }
  } catch (err) {
    activePages = Math.max(0, activePages - 1);
    if (context) await context.close().catch(() => {});
    throw err;
  }

  if (blockResources) {
    await installResourceBlocker(page);
  }

  const release = async () => {
    activePages = Math.max(0, activePages - 1);
    try {
      // Menutup context sekaligus menutup page & menghapus semua storage-nya.
      if (context) await context.close();
      else await page.close();
    } catch {
      // already closed
    }
  };

  return { page, release, isolated: Boolean(context) };
};

export const getStats = () => ({
  active: activePages,
  max: env.browserMaxContexts,
  browserReady: !!browserInstance,
});

export const closeBrowser = async () => {
  if (browserInstance) {
    await browserInstance.close().catch(() => {});
    browserInstance = null;
  }
};
