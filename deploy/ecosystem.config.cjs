// PM2 process definition for the cf-clearance API
// Usage (dari root project di VPS):
//   pm2 start deploy/ecosystem.config.cjs
//   pm2 save && pm2 startup
module.exports = {
  apps: [
    {
      name: 'cf-clearance',
      script: 'src/server.js',
      cwd: '/home/andhika/cf-clearance',
      instances: 1, // WAJIB 1: cache & rate limiter in-memory
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '300M',
      env: {
        NODE_ENV: 'production',
        PORT: '3001',
        TARGET_URL: 'https://cap.jhx.my.id',
        SOLVER_API_URL: 'https://cap.jhx.my.id',
        SOURCE_NAME: 'solver.dhiksn.my.id',
        REQUEST_TIMEOUT_MS: '10000',
        SOLVER_POLL_INTERVAL_MS: '3000',
        SOLVER_MAX_WAIT_MS: '90000', // < 100s batas Cloudflare edge (524)
        CACHE_TTL_SECONDS: '300',
        RATE_LIMIT_WINDOW_MS: '60000',
        RATE_LIMIT_MAX: '30',
        CORS_ORIGIN: '*'
      },
      out_file: '/home/andhika/.pm2/logs/cf-clearance-out.log',
      error_file: '/home/andhika/.pm2/logs/cf-clearance-err.log',
      time: true
    }
  ]
};
