// PM2 config untuk cf-clearance-api di VPS
// Usage: pm2 start deploy/ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'cf-clearance',
      script: 'src/server.js',
      cwd: '/home/andhika/cf-clearance',
      instances: 1, // WAJIB 1 — browser pool in-memory
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '600M',
      env: {
        NODE_ENV: 'production',
        PORT: '3001',
        APP_NAME: 'cf-clearance-api',
        RATE_LIMIT_WINDOW_MS: '60000',
        RATE_LIMIT_MAX: '200',
        BYPASS_RATE_LIMIT_WINDOW_MS: '60000',
        BYPASS_RATE_LIMIT_MAX: '10',
        CORS_ORIGIN: '*',
        BYPASS_TIMEOUT_MS: '60000',
        CHALLENGE_SETTLE_MS: '3000',
        BROWSER_MAX_CONTEXTS: '3',
        SESSION_TTL_MS: '1500000',  // 25 menit (cf_clearance default 30 menit; 5 menit buffer)
      },
      out_file: '/home/andhika/.pm2/logs/cf-clearance-out.log',
      error_file: '/home/andhika/.pm2/logs/cf-clearance-err.log',
      time: true,
    },
  ],
};
