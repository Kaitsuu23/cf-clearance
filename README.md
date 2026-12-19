# cf-clearance-api

REST API mandiri untuk **menembus Cloudflare WAF** dan **menyelesaikan Cloudflare Turnstile** — tanpa layanan solver eksternal. Semua dikerjakan lokal pakai **puppeteer-real-browser** (Chromium asli, anti-deteksi) dan **CycleTLS** (fingerprint TLS Chrome untuk request lanjutan).

- Mendapatkan cookie `cf_clearance` + headers session dari halaman yang dilindungi WAF.
- Menyelesaikan widget Turnstile dan mengembalikan `token` siap pakai.
- Memakai ulang session lewat cache per-domain, lalu mengirim request dengan fingerprint Chrome asli.
- Dilengkapi **web test console** dan **terminal SSH** (via WebSocket) bawaan.

> ⚠️ Gunakan hanya untuk aset/situs yang Anda berhak akses. Proyek ini tidak menyertakan solver CAPTCHA pihak ketiga; seluruh proses berjalan di browser lokal.

---

## Fitur

| Fitur | Deskripsi |
|-------|-----------|
| **WAF Session** | Bypass interstitial "Just a moment…", ambil cookie `cf_clearance`, `__rd`, dll. + User-Agent + headers. |
| **Session Cache** | Session di-cache per origin (default **28 menit**, mengikuti `expires` cookie `cf_clearance` yang default-nya 30 menit dengan buffer 2 menit). |
| **Page Source** | Bypass + ambil HTML penuh target dalam satu navigasi. |
| **Fetch (CycleTLS)** | Kirim GET/POST/PUT/DELETE/PATCH dengan cookie session + JA3 Chrome. Auto-retry sekali saat `403`/`0`. |
| **Turnstile Min** | Inject widget Turnstile dengan sitekey eksplisit → cepat. |
| **Turnstile Max** | Buka halaman asli, auto-detect sitekey, tangkap token. Tidak butuh sitekey. |
| **Isolasi Cookie** | Tiap request pakai `BrowserContext` incognito sendiri — cookie/storage tidak bocor antar request. |
| **Web Console** | UI uji di `/` untuk WAF, cache, fetch, source, Turnstile, status, dan SSH terminal. |
| **SSH Terminal** | Bridge WebSocket→SSH di `/ws/ssh`. Kredensial hanya dipakai per sesi, tidak disimpan. |

## Teknologi

- **Node.js** (ES Modules, `>=18`)
- **Express.js** + `express-rate-limit` + `cors`
- **puppeteer-real-browser** (rebrowser-puppeteer-core) — Chromium asli dengan patch anti-deteksi
- **puppeteer** — resolver path Chromium & browser pool
- **CycleTLS** — HTTP client dengan TLS/JA3 fingerprint Chrome
- **ssh2** + **ws** — terminal SSH via WebSocket
- **dotenv** — konfigurasi environment

---

## Cara Kerja

**WAF (`/api/waf-session`)**
1. `acquirePage()` membuat `BrowserContext` incognito baru (isolasi penuh per request).
2. Navigasi ke target; deteksi challenge dari judul (`Just a moment`, `cf_chl_opt`, dll.) dan URL.
3. Polling **cookie-first** tiap 250 ms: cookie `cf_clearance` dicek dulu, judul baru dibaca setelah cookie muncul (hemat round-trip).
4. Ambil cookies, `navigator.userAgent`, dan request headers (via CDP) — **tanpa navigasi ulang** (menghindari challenge baru).
5. Simpan ke cache per origin.

**Turnstile**
- **Min**: navigasi ke origin → bypass WAF bila perlu → pastikan script Turnstile tersedia (tunggu script bawaan page, inject bila tidak ada) → intercept `turnstile.render` → render widget dengan `sitekey` → poll token.
- **Max**: navigasi halaman penuh (`networkidle2`, fallback `domcontentloaded`) → tangkap token dari response body via CDP `Network` (**non-blocking**, request tidak di-pause) → auto-detect `sitekey` dari DOM/iframe → re-render dengan callback → poll token.

**Fetch (`/api/fetch`)**
- `autoSession: true` (default) → ambil session dari cache (atau bypass dulu bila kosong), kirim lewat CycleTLS dengan JA3 + `sec-ch-ua` yang konsisten dengan User-Agent. Kalau respons `403`/`0`, cache di-invalidate, bypass ulang, dan retry **sekali**.

**Optimasi bawaan**
- Resource blocking `image/media/font` saat load page (host Cloudflare selalu diizinkan).
- Polling 250 ms (configurable `SOLVER_POLL_MS`).
- Dedup solve in-flight per origin (request concurrent ke domain sama berbagi satu solve).
- `BrowserContext` terisolasi per request.

---

## Struktur Project

```text
.
├── src/
│   ├── config/env.js              # Konfigurasi dari .env
│   ├── controllers/
│   │   ├── bypassController.js     # WAF session, source, fetch, cache, status
│   │   ├── healthController.js
│   │   └── turnstileController.js
│   ├── middlewares/
│   │   ├── errorHandler.js
│   │   ├── rateLimiter.js
│   │   └── requestLogger.js
│   ├── routes/apiRoutes.js
│   ├── services/
│   │   ├── bypassService.js        # Solver WAF + page source
│   │   ├── cycleTlsClient.js       # Request ber-fingerprint Chrome
│   │   ├── sessionCache.js         # Cache session per origin
│   │   ├── sshTerminal.js          # WebSocket → SSH
│   │   └── turnstileService.js     # Solver Turnstile min/max
│   ├── utils/
│   │   ├── AppError.js
│   │   ├── asyncHandler.js
│   │   ├── browserPool.js          # Pool browser + isolasi context + resource blocking
│   │   ├── cfChallenge.js          # Deteksi & tunggu challenge CF (shared)
│   │   ├── logger.js
│   │   ├── response.js
│   │   └── validator.js
│   ├── app.js
│   └── server.js
├── deploy/
│   ├── ecosystem.config.cjs        # Konfigurasi PM2
│   ├── setup-vps.sh                # Setup pertama di VPS
│   ├── update.sh                   # git pull + restart
│   └── cloudflared.md              # Catatan Cloudflare Tunnel
├── public/index.html               # Web test console
├── .env.example
├── package.json
└── README.md
```

---

## Instalasi & Menjalankan

### 1. Install dependencies

```bash
npm install
```

`puppeteer` akan mengunduh Chromium otomatis saat install. Untuk memakai Chrome yang sudah ada, set `CHROME_PATH`.

### 2. Konfigurasi `.env`

```bash
cp .env.example .env
```

### 3. Jalankan

```bash
npm start      # production
npm run dev    # auto-reload (node --watch)
```

Server default berjalan di **`http://localhost:3001`**. Buka `/` untuk web test console.

### Linux / VPS

`puppeteer-real-browser` dijalankan dengan `headless: false` (Cloudflare mendeteksi `headless: true`), jadi di VPS **wajib ada xvfb** + library Chromium. `deploy/setup-vps.sh` sudah mengurus ini.

---

## Konfigurasi Environment

| Variabel | Default | Keterangan |
|----------|---------|------------|
| `PORT` | `3001` | Port HTTP server. |
| `NODE_ENV` | `development` | `production` untuk deploy. |
| `APP_NAME` | `cf-clearance-api` | Nilai `source` di setiap response. |
| `CORS_ORIGIN` | `*` | Daftar origin dipisah koma, atau `*`. |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Jendela rate limit umum. |
| `RATE_LIMIT_MAX` | `200` | Maks request umum per jendela per IP. |
| `BYPASS_RATE_LIMIT_WINDOW_MS` | `60000` | Jendela rate limit endpoint browser. |
| `BYPASS_RATE_LIMIT_MAX` | `10` | Maks request endpoint browser per jendela per IP. |
| `BYPASS_TIMEOUT_MS` | `60000` | Timeout default solve (ms). Bisa dioverride via `timeoutMs`. |
| `CHALLENGE_SETTLE_MS` | `3000` | Jeda setelah challenge clear (CF kadang redirect sekali lagi). |
| `BROWSER_MAX_CONTEXTS` | `3` | Maks page/context concurrent. Di atas ini → `503 BROWSER_AT_CAPACITY`. |
| `SESSION_TTL_MS` | `1680000` | TTL cache session (ms) = 28 menit (cookie `cf_clearance` default 30 menit, 2 menit buffer). |
| `BLOCK_RESOURCES` | `true` | Blok `image`/`media`/`font` agar load lebih cepat. |
| `SOLVER_POLL_MS` | `250` | Interval polling `cf_clearance`/token. |
| `ISOLATE_CONTEXTS` | `true` | Isolasi cookie via `BrowserContext` per request. |
| `CHROME_PATH` | — | (Opsional) Path binary Chrome/Chromium. |

---

## Dokumentasi API

Semua endpoint mengembalikan format konsisten:

```json
{
  "success": true,
  "source": "cf-clearance-api",
  "data": {}
}
```

Error:

```json
{
  "success": false,
  "source": "cf-clearance-api",
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "\"url\" must be a valid http(s) URL.",
    "details": { "field": "url" }
  }
}
```

**Rate limit** (per IP, header standar `RateLimit-*`):
- Umum (`/api/*`): `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` (default 200/menit).
- Berat (`/api/waf-session`, `/api/source`, `/api/turnstile/min`, `/api/turnstile/max`): `BYPASS_RATE_LIMIT_MAX` / `BYPASS_RATE_LIMIT_WINDOW_MS` (default 10/menit). Untuk request berikutnya ke domain yang sama, gunakan `/api/fetch` dengan `autoSession`.

---

### 1. `POST /api/waf-session`

Menembus WAF dan mengembalikan cookies + headers session.

**Body**

| Field | Tipe | Wajib | Keterangan |
|-------|------|-------|------------|
| `url` | string | ✅ | URL target (http/https). |
| `timeoutMs` | number | — | Timeout solve, `5000`–`120000`. |
| `force` | boolean | — | `true` = bypass ulang walau ada cache. |

```bash
curl -X POST http://localhost:3001/api/waf-session \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://apiii-xrina.my.id/docs"}'
```

**Contoh response**

```json
{
  "success": true,
  "source": "cf-clearance-api",
  "data": {
    "cookies": [
      { "name": "cf_clearance", "value": "...", "domain": ".apiii-xrina.my.id" },
      { "name": "__rd", "value": "...", "domain": ".apiii-xrina.my.id" }
    ],
    "headers": { "user-agent": "Mozilla/5.0 ...", "accept-language": "en-US,en;q=0.9" },
    "userAgent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ... Chrome/158.0.0.0 Safari/537.36",
    "url": "https://apiii-xrina.my.id/docs",
    "title": "Docs Xrina API - Daftar Endpoint Rin API's",
    "solveTimeMs": 13348,
    "sessionId": "784f63c9",
    "cachedAt": "2026-12-16T01:46:41.703Z",
    "expiresAt": "2026-12-16T02:14:41.703Z",
    "fromCache": false
  }
}
```

Panggilan berikutnya ke origin yang sama → `fromCache: true` dan kembali dalam hitungan milidetik.

---

### 2. `POST /api/source`

Bypass + ambil HTML penuh halaman.

**Body:** `url` (wajib), `timeoutMs` (opsional).

```json
{
  "success": true,
  "source": "cf-clearance-api",
  "data": {
    "html": "<!DOCTYPE html><html>...</html>",
    "cookies": [ { "name": "cf_clearance", "value": "..." } ],
    "userAgent": "Mozilla/5.0 ...",
    "title": "Docs Xrina API",
    "solveTimeMs": 14120
  }
}
```

---

### 3. `POST /api/fetch`

Kirim request ke target memakai cookie session + fingerprint TLS Chrome.

**Body**

| Field | Tipe | Wajib | Keterangan |
|-------|------|-------|------------|
| `url` | string | ✅ | URL tujuan. |
| `autoSession` | boolean | — | Default `true`. Ambil session otomatis dari cache. |
| `cookies` | array | — | Dipakai saat `autoSession: false`. |
| `headers` | object | — | Header tambahan. |
| `userAgent` | string | — | UA manual (mode manual). |
| `method` | string | — | `get`/`post`/`put`/`delete`/`patch` (default `get`). |
| `body` | string/object | — | Body request. |
| `ja3` | string | — | Override JA3 fingerprint. |

Catatan `autoSession`:
- Cache ada → pakai langsung.
- Cache kosong → bypass dulu, lalu fetch.
- Hasil `403`/`0` → invalidate cache, bypass ulang, retry **sekali**.

```bash
curl -X POST http://localhost:3001/api/fetch \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://apiii-xrina.my.id/docs","autoSession":true}'
```

**Contoh response**

```json
{
  "success": true,
  "source": "cf-clearance-api",
  "data": {
    "status": 200,
    "body": "<!DOCTYPE html>...",
    "headers": { "content-type": "text/html; charset=utf-8", "server": "cloudflare" },
    "sessionId": "27c265d5",
    "fromCache": true,
    "retried": false
  }
}
```

---

### 4. `POST /api/turnstile/min`

Selesaikan Turnstile dengan **sitekey eksplisit** (navigasi ringan).

**Body**

| Field | Tipe | Wajib | Keterangan |
|-------|------|-------|------------|
| `url` | string | ✅ | URL target. |
| `sitekey` | string | ✅ | Sitekey Turnstile. |
| `timeoutMs` | number | — | `5000`–`120000`. |

```bash
curl -X POST http://localhost:3001/api/turnstile/min \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://demo.turnstile.workers.dev/","sitekey":"1x00000000000000000000AA"}'
```

```json
{
  "success": true,
  "source": "cf-clearance-api",
  "data": {
    "token": "XXXX.DUMMY.TOKEN.XXXX",
    "sitekey": "1x00000000000000000000AA",
    "url": "https://demo.turnstile.workers.dev/",
    "mode": "turnstile-min",
    "solveTimeMs": 2465
  }
}
```

---

### 5. `POST /api/turnstile/max`

Selesaikan Turnstile tanpa tahu sitekey — dibuka dari halaman asli, sitekey di-auto-detect.

**Body:** `url` (wajib), `timeoutMs` (opsional).

```json
{
  "success": true,
  "source": "cf-clearance-api",
  "data": {
    "token": "XXXX.DUMMY.TOKEN.XXXX",
    "sitekey": "1x00000000000000000000AA",
    "url": "https://demo.turnstile.workers.dev/",
    "mode": "turnstile-max",
    "solveTimeMs": 4628,
    "cookies": [ { "name": "cf_clearance", "value": "..." } ],
    "userAgent": "Mozilla/5.0 ..."
  }
}
```

> **Token Turnstile berumur ~300 detik.** Gunakan segera setelah didapat, jangan di-cache. Token sitekey test (`1x00000000000000000000AA`) akan berupa dummy (`XXXX.DUMMY.TOKEN.XXXX`).

---

### 6. `DELETE /api/session`

Hapus paksa session cache untuk sebuah origin (simulasi expired).

**Body:** `{ "url": "https://example.com" }`

```json
{ "success": true, "source": "cf-clearance-api", "data": { "invalidated": "https://example.com" } }
```

---

### 7. `GET /api/status`

Statistik browser pool + daftar session aktif.

```json
{
  "success": true,
  "source": "cf-clearance-api",
  "data": {
    "browser": { "active": 0, "max": 3, "browserReady": true },
    "sessions": [
      {
        "sessionId": "27c265d5",
        "origin": "https://apiii-xrina.my.id",
        "cachedAt": "2026-12-16T01:47:16.978Z",
        "expiresAt": "2026-12-16T02:15:16.978Z",
        "remainingMs": 1677697,
        "remainingMin": 28,
        "cookieCount": 2,
        "hasCfClearance": true
      }
    ]
  }
}
```

---

### 8. `GET /api/health`

Status API sendiri.

```json
{
  "success": true,
  "source": "cf-clearance-api",
  "data": {
    "status": "ok",
    "environment": "production",
    "uptimeSeconds": 3600,
    "timestamp": "2026-12-16 08:30:00 WIB",
    "browser": { "active": 0, "max": 3, "browserReady": true }
  }
}
```

---

### WebSocket `GET /ws/ssh`

Terminal SSH interaktif. Kredensial dikirim per sesi oleh klien dan **tidak disimpan** di server.

Pesan klien → server:

```json
{ "type": "connect", "host": "1.2.3.4", "port": 22, "username": "root", "password": "..." }
{ "type": "connect", "host": "1.2.3.4", "username": "root", "privateKey": "-----BEGIN OPENSSH PRIVATE KEY-----..." }
{ "type": "input", "data": "ls -la\n" }
{ "type": "resize", "cols": 120, "rows": 40 }
```

Pesan server → klien:

```json
{ "type": "status", "status": "connecting" }
{ "type": "status", "status": "connected" }
{ "type": "data", "data": "output terminal..." }
{ "type": "error", "message": "SSH error: ..." }
{ "type": "status", "status": "disconnected" }
```

---

### Kode Error Umum

| `code` | HTTP | Arti |
|--------|------|------|
| `VALIDATION_ERROR` | 400 | Body/parameter tidak valid. |
| `RATE_LIMIT_EXCEEDED` | 429 | Melebihi rate limit. |
| `CHALLENGE_TIMEOUT` | 504 | Challenge WAF tidak selesai dalam batas waktu. |
| `WAF_TIMEOUT` | 504 | WAF timeout pada alur Turnstile. |
| `TURNSTILE_TIMEOUT` | 504 | Token Turnstile tidak didapat. |
| `BROWSER_AT_CAPACITY` | 503 | Page concurrent melebihi `BROWSER_MAX_CONTEXTS`. |
| `CYCLETLS_REQUEST_FAILED` | 502 | Request CycleTLS gagal (jaringan/TLS). |
| `NOT_FOUND` | 404 | Route tidak ada. |

---

## Web Test Console

Buka `http://localhost:3001/` untuk UI pengujian:

- **WAF Session** → tombol *Get WAF Session*, tampilkan tabel cookie.
- **Session Cache** → daftar session + tombol *Invalidate*.
- **Fetch** → request dengan `autoSession` (checkbox).
- **Page Source** → ambil HTML.
- **Turnstile Solver** → tombol *Min* / *Max* + kotak token siap copy.
- **Browser Pool / Health** → refresh status.
- **SSH Terminal** → terminal interaktif via `/ws/ssh`.

---

## Deploy ke VPS

### Sekali setup

```bash
npm ci
cp .env.example .env      # sesuaikan bila perlu
bash deploy/setup-vps.sh  # install xvfb + libs, PM2, jalankan app, setup cloudflared
```

### Update

```bash
bash deploy/update.sh     # git pull + pm2 restart
```

### PM2

`deploy/ecosystem.config.cjs` sudah disiapkan. **Wajib `instances: 1`** karena browser pool disimpan in-memory per proses.

```bash
pm2 start deploy/ecosystem.config.cjs
pm2 logs cf-clearance
```

### Cloudflare Tunnel

Lihat `deploy/cloudflared.md`. Catatan penting:

- Edge Cloudflare menutup request **> ~100 detik** (HTTP 524). Jaga `BYPASS_TIMEOUT_MS`/`timeoutMs` di bawah itu.
- `app.set('trust proxy', 1)` aktif sehingga rate limiter memakai IP asli (via `X-Forwarded-For`).

---

## Catatan & Limitasi

- **Satu proses = satu browser instance.** Jangan pakai `cluster`/`instances > 1`; cache session & pool tidak dibagi antar proses.
- Chromium dijalankan **non-headless** (dibutuhkan untuk lolos deteksi CF); di Linux pakai xvfb.
- Turnstile token **~300 detik** — jangan di-cache.
- Situs yang sangat agresif bisa me-refresh `cf_clearance`; `/api/fetch` menangani `403` dengan retry otomatis sekali.
- Bila target bermasalah karena resource blocking, set `BLOCK_RESOURCES=false`. Bila environment tidak mendukung isolasi context, set `ISOLATE_CONTEXTS=false`.