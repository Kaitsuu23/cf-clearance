/**
 * Browser pool — satu Chromium instance, tiap request dapat Page baru.
 *
 * Strategi isolasi:
 *   - Pakai default context (bukan incognito) agar CF challenge bisa
 *     persist state antar navigasi kalau perlu
 *   - Cookie dibersihkan manual sebelum tiap request via page.deleteCookie()
 *   - TIDAK pakai setRequestInterception — konflik dengan rebrowser patches
 *     dan bisa interrupt CF challenge scripts
 *
 * Linux / VPS:
 *   - headless: false + disableXvfb: false → xvfb virtual display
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
  '--window-size=1280,720',
  '--lang=en-US,en',
  // GPU disable hanya di Linux — di Windows justru bisa bantu rendering
  ...(isLinux ? ['--disable-gpu'] : []),
  // no-zygote DIHAPUS — bikin subprocess Chrome tidak spawn di beberapa VPS
];

const launchBrowser = async () => {
  const chromePath = process.env.CHROME_PATH || await puppeteer.executablePath();
  logger.info('Launching browser instance...', { platform: process.platform, chromePath });

  const { browser } = await connect({
    headless: false,
    turnstile: true,
    disableXvfb: !isLinux,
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
 * Acquire a fresh Page.
 * Pakai default context — TIDAK pakai isolated BrowserContext karena:
 *  1. CF managed challenge perlu state/cookie persistence antar navigasi
 *  2. createBrowserContext() di rebrowser crash "Requesting main frame too early!"
 *
 * Cookie dibersihkan manual via deleteCookie() sebelum navigasi.
 * TIDAK pakai setRequestInterception — konflik dengan rebrowser patches.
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

  // Bersihkan cookie sisa request lain
  try {
    const cookies = await page.cookies();
    if (cookies.length > 0) await page.deleteCookie(...cookies);
  } catch { /* ignore */ }

  const release = async () => {
    activePages = Math.max(0, activePages - 1);
    try { await page.close(); } catch { /* already closed */ }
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
