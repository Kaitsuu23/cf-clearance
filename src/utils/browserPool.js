/**
 * Browser pool — satu Chromium instance, tiap request dapat Page baru.
 *
 * Isolasi antar request:
 *   - Tiap page navigasi ke about:blank dulu sebelum target, lalu
 *     cookies di-delete via page.deleteCookie() — scope per-page, tidak
 *     ganggu page lain yang concurrent.
 *   - Network.clearBrowserCookies dihindari karena itu global (clear semua page).
 *
 * Kenapa tidak pakai createBrowserContext():
 *   puppeteer-real-browser (rebrowser-core) crash "Requesting main frame too early!"
 *   ketika evaluateOnNewDocument dipanggil dari isolated BrowserContext.
 *   Known limitation — solusinya pakai default context + isolasi manual.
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
 * Acquire a fresh Page isolated dari request lain.
 *
 * Isolasi dilakukan dengan:
 *  1. Navigasi ke about:blank terlebih dahulu
 *  2. Hapus semua cookies yang ada di page ini via page.deleteCookie()
 *     (scope per-page, tidak mengganggu page concurrent lain)
 *
 * Returns { page, release } — MUST call release() when done.
 */
export const acquirePage = async () => {
  if (activePages >= env.browserMaxContexts) {
    const err = new Error(
      `Browser at capacity (${env.browserMaxContexts} concurrent pages). Try again shortly.`
    );
    err.code = 'BROWSER_AT_CAPACITY';
    err.statusCode = 503;
    throw err;
  }

  const browser = await getBrowser();
  const page = await browser.newPage();
  activePages++;

  // Isolasi: hapus cookies existing di page ini saja
  try {
    const existingCookies = await page.cookies();
    if (existingCookies.length > 0) {
      await page.deleteCookie(...existingCookies);
    }
  } catch {
    // ignore — page masih fresh
  }

  const release = async () => {
    activePages = Math.max(0, activePages - 1);
    try {
      await page.close();
    } catch {
      // already closed
    }
  };

  return { page, release };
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
