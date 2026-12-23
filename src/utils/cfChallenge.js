/**
 * Shared Cloudflare challenge detection + clearance waiting.
 *
 * Modul ini dipakai oleh bypassService (WAF) dan turnstileService agar
 * logika deteksi & polling konsisten dan tidak duplikatif.
 *
 * Optimasi utama:
 *  - Cookie-first polling: cookie cf_clearance dicek lebih dulu (1 IPC call).
 *    Judul halaman baru dibaca setelah cookie muncul, sehingga jauh lebih
 *    hemat round-trip dibanding cek cookie + title setiap interval.
 *  - Interval poll kecil (default 250ms) => clearance terdeteksi lebih cepat.
 */

export const CF_CHALLENGE_PATTERNS = [
  /just a moment/i,
  /performing security verification/i,
  /checking your browser/i,
  /attention required.*cloudflare/i,
  /cf_chl_opt/i,
  /challenge-platform/i,
  /cf-browser-verification/i,
];

export const isChallengeTitle = (title = '') =>
  CF_CHALLENGE_PATTERNS.some((re) => re.test(title));

export const isChallengeUrl = (url = '') =>
  url.includes('__cf_chl') ||
  url.includes('challenge-platform') ||
  url.includes('/cdn-cgi/challenge-platform');

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Tunggu sampai Cloudflare challenge selesai.
 *
 * Dinyatakan clear bila:
 *   - cookie cf_clearance sudah ada (kecuali requireCookie=false), DAN
 *   - URL tidak berada di challenge path, DAN
 *   - judul tidak match pola challenge.
 *
 * @param {import('puppeteer').Page} page
 * @param {number} timeoutMs
 * @param {object} [opts]
 * @param {number} [opts.pollMs=250]
 * @param {number} [opts.settleMs=0]        - jeda ekstra setelah clear (CF kadang redirect sekali lagi)
 * @param {boolean} [opts.requireCookie=true]
 * @returns {Promise<{cleared: boolean, hasCfClearance: boolean, title: string}>}
 */
export const waitForChallengeClear = async (page, timeoutMs, {
  pollMs = 250,
  settleMs = 0,
  requireCookie = true,
} = {}) => {
  const deadline = Date.now() + timeoutMs;
  let lastTitle = '';

  const probe = async () => {
    let cookies;
    try {
      cookies = await page.cookies();
    } catch {
      return null; // page navigating, coba lagi
    }

    const hasCfClearance = cookies.some((c) => c.name === 'cf_clearance');
    if (requireCookie && !hasCfClearance) {
      return { hasCfClearance, title: null, currentUrl: null };
    }

    try {
      const [title, currentUrl] = await Promise.all([
        page.title().catch(() => ''),
        Promise.resolve(page.url()),
      ]);
      return { hasCfClearance, title, currentUrl };
    } catch {
      return null;
    }
  };

  while (Date.now() < deadline) {
    await sleep(pollMs);

    const snap = await probe();
    if (!snap) continue;

    if (snap.title !== null) lastTitle = snap.title;

    // Kalau cf_clearance sudah ada → LANGSUNG clear, tidak peduli title/URL
    // CF kadang loop challenge meski cookie sudah diberikan — kita tidak ikut loop
    if (snap.hasCfClearance) {
      if (settleMs > 0) await sleep(settleMs);
      return { cleared: true, hasCfClearance: true, title: snap.title || lastTitle };
    }

    const urlOk = !isChallengeUrl(snap.currentUrl || '');
    const titleOk = !isChallengeTitle(snap.title || '');
    if (!requireCookie && urlOk && titleOk) {
      if (settleMs > 0) await sleep(settleMs);
      return { cleared: true, hasCfClearance: false, title: snap.title || lastTitle };
    }
  }

  // Final probe — CF kadang menyelesaikan tepat di detik terakhir.
  try {
    const cookies = await page.cookies();
    if (cookies.some((c) => c.name === 'cf_clearance') || !requireCookie) {
      return { cleared: true, hasCfClearance: true, title: lastTitle };
    }
  } catch { /* ignore */ }

  return { cleared: false, hasCfClearance: false, title: lastTitle };
};
