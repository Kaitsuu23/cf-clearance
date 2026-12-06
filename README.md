# cap.jhx.my.id Public Scraper REST API

REST API berbasis **Node.js (ES Modules)** dan **Express.js** untuk mengambil informasi publik dari website [`https://cap.jhx.my.id/`](https://cap.jhx.my.id/) menggunakan **Axios** dan **Cheerio** (tanpa browser automation seperti Puppeteer, Playwright, atau Selenium, serta tanpa melakukan bypass CAPTCHA/Cloudflare Challenge/autentikasi).

---

## Teknologi

- **Node.js** (ES Modules, `>=18.0.0`)
- **Express.js**
- **Axios** (HTTP client dengan timeout & error handling informatif)
- **Cheerio** (HTML parser)
- **dotenv** (Konfigurasi environment)
- **CORS**
- **node-cache** (In-memory caching hasil scraping)
- **express-rate-limit** (Rate limiting)

---

## Struktur Project

```text
.
├── src/
│   ├── config/
│   │   ├── cache.js
│   │   └── env.js
│   ├── controllers/
│   │   ├── healthController.js
│   │   └── scrapeController.js
│   ├── middlewares/
│   │   ├── errorHandler.js
│   │   ├── rateLimiter.js
│   │   └── requestLogger.js
│   ├── routes/
│   │   └── apiRoutes.js
│   ├── services/
│   │   ├── httpClient.js
│   │   └── scraperService.js
│   ├── utils/
│   │   ├── AppError.js
│   │   ├── asyncHandler.js
│   │   ├── logger.js
│   │   ├── response.js
│   │   └── validator.js
│   ├── app.js
│   └── server.js
├── .env
├── .env.example
├── .gitignore
├── package.json
└── README.md
```

---

## Instalasi & Menjalankan Project

### 1. Install Dependencies

```bash
npm install
```

### 2. Konfigurasi `.env`

Salin `.env.example` ke `.env` (jika belum ada) dan sesuaikan nilainya:

```env
PORT=3000
NODE_ENV=development
TARGET_URL=https://cap.jhx.my.id
SOURCE_NAME=cap.jhx.my.id
REQUEST_TIMEOUT_MS=10000
CACHE_TTL_SECONDS=300
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=60
CORS_ORIGIN=*
```

### 3. Jalankan Server

Development (auto-reload):
```bash
npm run dev
```

Production:
```bash
npm start
```

---

## Deploy ke VPS

### Menggunakan PM2

```bash
npm install --omit=dev
cp .env.example .env
# Edit .env sesuai kebutuhan production (mis. NODE_ENV=production)
npm install -g pm2
pm2 start src/server.js --name cap-jhx-scraper
pm2 save
pm2 startup
```

### Contoh Reverse Proxy Nginx

```nginx
server {
    listen 80;
    server_name api.domainanda.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## Dokumentasi API

Semua endpoint mengembalikan format JSON yang konsisten:

```json
{
  "success": true,
  "source": "cap.jhx.my.id",
  "data": {}
}
```

Query parameter opsional untuk endpoint scraping (`/api/home`, `/api/docs`, `/api/info`):
- `refresh=true|false` — Jika `true`, mengabaikan cache dan mengambil ulang data dari sumber.

---

### 1. `GET /api/home`

Mengambil informasi halaman utama: judul website, deskripsi, informasi layanan, dan daftar fitur yang tersedia.

**Contoh Response:**
```json
{
  "success": true,
  "source": "cap.jhx.my.id",
  "data": {
    "title": "JH-Solver | Ultimate Captcha Solver API",
    "description": "Premium Cloudflare Turnstile Solver API with advanced queue system, real-time monitoring, and 99.9% uptime. Developed by JH a.k.a Dhika.",
    "service": {
      "name": "JH-SOLVER",
      "author": "JamvanHax0r",
      "status": "SYSTEM ONLINE — Hello There!",
      "url": "https://cap.jhx.my.id"
    },
    "features": [
      {
        "name": "turnstile-min",
        "description": "Fast Turnstile solver menggunakan fake page injection. Cocok untuk website dengan Turnstile sederhana. Response time: 5-15 detik. Requires SiteKey"
      },
      {
        "name": "turnstile-max",
        "description": "Advanced Turnstile solver dengan full page rendering. Lebih akurat untuk website dengan proteksi tinggi. Response time: 10-30 detik. No SiteKey needed"
      },
      {
        "name": "waf-session",
        "description": "Mendapatkan cookies dan headers dari Cloudflare WAF session. Berguna untuk membuat session yang bisa digunakan berulang kali. No SiteKey needed"
      },
      {
        "name": "source",
        "description": "Mengambil source code HTML dari website target setelah berhasil bypass Cloudflare protection (Just a Moment flagged). No SiteKey needed"
      }
    ],
    "scrapedAt": "2026-12-05T23:07:00.539Z",
    "cached": false
  }
}
```

---

### 2. `GET /api/docs`

Mengambil dokumentasi API publik yang tercantum di halaman target: daftar endpoint, HTTP method, parameter, deskripsi endpoint, solver modes, dan contoh response.

**Contoh Response:**
```json
{
  "success": true,
  "source": "cap.jhx.my.id",
  "data": {
    "baseUrl": "https://cap.jhx.my.id",
    "endpoints": [
      {
        "method": "POST",
        "path": "/api/createTask",
        "summary": "Create Solve Task",
        "description": "Create a new captcha solving task. Returns a unique jobId that you'll use to fetch the result.",
        "parameters": [
          {
            "name": "url",
            "label": "TARGET URL",
            "type": "string",
            "required": true,
            "example": "https://example.com"
          },
          {
            "name": "sitekey",
            "label": "SITEKEY",
            "type": "string",
            "required": true,
            "example": "0x4AAAAAAB6QhQUK_Fx885qf"
          },
          {
            "name": "type",
            "label": "SOLVER MODE",
            "type": "enum",
            "required": false,
            "options": [
              {
                "value": "turnstile-min",
                "label": "Turnstile Minimal (Fast) - Needs SiteKey"
              },
              {
                "value": "turnstile-max",
                "label": "Turnstile Max (Accurate) - No SiteKey"
              },
              {
                "value": "waf-session",
                "label": "WAF Session - No SiteKey Needed"
              },
              {
                "value": "source",
                "label": "Get Source Code (CF Challenge Bypasser) - No SiteKey Needed"
              }
            ]
          },
          {
            "name": "proxy",
            "label": "PROXY (Optional)",
            "type": "string",
            "required": false,
            "example": "http://user:pass@host:8080"
          }
        ]
      },
      {
        "method": "POST",
        "path": "/api/getResult",
        "summary": "Get Task Result",
        "description": "Fetch the result of a previously created task using the jobId.",
        "parameters": [
          {
            "name": "jobId",
            "label": "JOB ID",
            "type": "string",
            "required": true,
            "example": "JHCap_A1B2"
          }
        ]
      },
      {
        "method": "GET",
        "path": "/api/stats",
        "summary": "Get Public Server Stats",
        "description": "Publicly polled by the homepage dashboard to display uptime, queueSize, totalSolved, and bannedIPs.",
        "parameters": []
      }
    ],
    "solverModes": [
      {
        "name": "turnstile-min",
        "description": "Fast Turnstile solver menggunakan fake page injection..."
      }
    ],
    "responseExamples": [
      {
        "type": "SUCCESS",
        "body": {
          "Developer": "JH a.k.a Dhika",
          "Kesayangan": "Fiony Alveria",
          "success": true,
          "jobId": "JHCap_A1B2",
          "status": "ready",
          "solution": {
            "token": "1.35mGoqLuEQJrpyceOKx...xxx",
            "userAgent": "Mozilla/5.0..."
          },
          "solveTime": "8.53s"
        }
      }
    ],
    "scrapedAt": "2026-12-05T23:07:00.589Z",
    "cached": false
  }
}
```

---

### 3. `GET /api/info`

Mengambil informasi layanan: nama layanan, versi (jika dipublikasikan; `null` jika tidak tersedia di halaman), status layanan, developer, serta statistik publik `/api/stats` jika dapat diakses.

**Contoh Response:**
```json
{
  "success": true,
  "source": "cap.jhx.my.id",
  "data": {
    "serviceName": "JH-SOLVER",
    "version": null,
    "status": "SYSTEM ONLINE — Hello There!",
    "developer": "JamvanHax0r",
    "supportedBy": [
      "BCCTeam",
      "FLMGroup",
      "Fiony Bot"
    ],
    "liveStats": {
      "uptime": "1d 10h 3m",
      "queueSize": 0,
      "activeTasks": 0,
      "totalSolved": 159,
      "bannedIPs": 24,
      "tasksProcessed": 160
    },
    "scrapedAt": "2026-12-05T23:07:00.967Z",
    "cached": false
  }
}
```

---

### 4. `GET /api/health`

Memeriksa status REST API sendiri beserta statistik cache.

**Contoh Response:**
```json
{
  "success": true,
  "source": "cap.jhx.my.id",
  "data": {
    "status": "ok",
    "environment": "development",
    "uptimeSeconds": 2,
    "timestamp": "2026-12-05T23:07:00.971Z",
    "cache": {
      "keys": 4,
      "hits": 2,
      "misses": 4
    }
  }
}
```

---

### Contoh Error Response

Jika input tidak valid (`400`), route tidak ditemukan (`404`), rate limit terlampaui (`429`), atau target tidak dapat diakses (`502`/`504`):

```json
{
  "success": false,
  "source": "cap.jhx.my.id",
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid query parameter(s): foo",
    "details": {
      "allowedParams": ["refresh"]
    }
  }
}
```
