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
 *
 * Anti false-positive:
 *  - Clearance hanya dianggap valid kalau cookie cf_clearance ADA, URL bukan
 *    challenge path, DAN judul bukan judul challenge (tidak boleh kosong
 *    karena gagal baca saat navigasi).
 *  - Harus terkonfirmasi 2 poll berturut-turut, lalu dicek ulang setelah
 *    settleMs (CF kadang reload/redirect sekali lagi).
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
 * Tunggu sampai Cloudflare challenge benar-benar selesai.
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
  let stableHits = 0;

  const probe = async () => {
    let cookies;
    try {
      cookies = await page.cookies();
    } catch {
      return null; // page navigating, coba lagi
    }

    const hasCfClearance = cookies.some((c) => c.name === 'cf_clearance');
    if (requireCookie && !hasCfClearance) {
      return { hasCfClearance, title: null, currentUrl: null, cleared: false };
    }

    let title;
    try {
      title = await page.title();
    } catch {
      return null; // navigasi — jangan dianggap clear
    }

    let currentUrl = '';
    try {
      currentUrl = page.url() || '';
    } catch { /* ignore */ }

    const titleStr = typeof title === 'string' ? title : '';
    const challengeTitle = isChallengeTitle(titleStr);
    const challengeUrl = isChallengeUrl(currentUrl);

    let titleOk = titleStr.length > 0 && !challengeTitle;
    if (!titleOk && titleStr.length === 0 && !challengeTitle) {
      // Judul kosong bisa berarti transisi navigasi atau halaman tanpa <title>.
      // Hanya anggap aman kalau dokumen sudah selesai load dan URL bukan challenge.
      try {
        const readyState = await page.evaluate(() => document.readyState);
        titleOk = readyState === 'complete' && !challengeUrl;
      } catch {
        titleOk = false;
      }
    }

    const cleared =
      (hasCfClearance || !requireCookie) &&
      !challengeUrl &&
      titleOk;

    return { hasCfClearance, title: titleStr, currentUrl, cleared };
  };

  while (Date.now() < deadline) {
    await sleep(pollMs);

    const snap = await probe();
    if (!snap) {
      stableHits = 0;
      continue;
    }

    if (snap.title) lastTitle = snap.title;

    if (!snap.cleared) {
      stableHits = 0;
      continue;
    }

    stableHits += 1;
    if (stableHits < 2) continue;

    // Konfirmasi ulang setelah settle — CF kadang reload/redirect dan
    // kembali ke halaman challenge sesaat.
    if (settleMs > 0) {
      await sleep(settleMs);
      const confirm = await probe();
      if (!confirm?.cleared) {
        stableHits = 0;
        continue;
      }
      return { cleared: true, hasCfClearance: confirm.hasCfClearance, title: confirm.title || lastTitle };
    }

    return { cleared: true, hasCfClearance: snap.hasCfClearance, title: snap.title || lastTitle };
  }

  return { cleared: false, hasCfClearance: false, title: lastTitle };
};
