#!/usr/bin/env bash
# Setup pertama kali untuk cf-clearance API di VPS
# Jalanin dari root project di VPS: bash deploy/setup-vps.sh
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="cf-clearance"
PORT="3001"
CLOUDFLARED_CONF="/etc/cloudflared/config.yml"
TUNNEL_ID="48d3c9a6-891e-4253-a75e-47c7e5035471"
HOSTNAME="solver.dhiksn.my.id"

echo "==> App dir: ${APP_DIR}"

# 1. System dependencies — xvfb + Chromium libs wajib untuk puppeteer-real-browser di Linux
echo "==> Cek & install system dependencies..."
if command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -qq
  sudo apt-get install -y -qq \
    xvfb \
    libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
    libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
    libgbm1 libasound2 libpango-1.0-0 libcairo2 libxshmfence1 \
    fonts-liberation fonts-noto-color-emoji \
    wget ca-certificates 2>/dev/null || true
  echo "==> System deps OK"
fi

# 2. PM2
if ! command -v pm2 >/dev/null 2>&1; then
  echo "==> PM2 belum ada, install global..."
  npm install -g pm2
fi

# 3. Node.js dependencies (puppeteer akan download Chromium otomatis)
echo "==> npm ci..."
npm ci --prefix "${APP_DIR}"

# 4. Jalankan via PM2
pm2 delete "${APP_NAME}" >/dev/null 2>&1 || true
pm2 start "${APP_DIR}/deploy/ecosystem.config.cjs"
pm2 save
pm2 startup systemd -u "$(whoami)" --hp "$HOME" >/dev/null 2>&1 || true

# 5. Cek hidup
sleep 3
if curl -sf "http://localhost:${PORT}/api/health" >/dev/null; then
  echo "==> App jalan di port ${PORT} ✅"
else
  echo "!! App tidak merespon. Cek: pm2 logs ${APP_NAME}"
  exit 1
fi

# 6. DNS route cloudflared
cloudflared tunnel route dns "${TUNNEL_ID}" "${HOSTNAME}" 2>/dev/null \
  && echo "==> DNS route ${HOSTNAME} OK" \
  || echo "==> DNS route sudah ada / cek dashboard"

# 7. Tambah ingress config kalau belum ada
if [ -f "${CLOUDFLARED_CONF}" ]; then
  if grep -q "${HOSTNAME}" "${CLOUDFLARED_CONF}"; then
    echo "==> Ingress ${HOSTNAME} sudah ada, skip"
  else
    echo "==> Menambahkan ingress rule ke ${CLOUDFLARED_CONF}"
    TMP=$(mktemp)
    awk -v host="${HOSTNAME}" -v port="${PORT}" '
      /- service: http_status:404/ && !done {
        print "  - hostname: " host
        print "    service: http://localhost:" port
        done=1
      }
      { print }
    ' "${CLOUDFLARED_CONF}" > "${TMP}"
    sudo cp "${TMP}" "${CLOUDFLARED_CONF}"
    rm -f "${TMP}"
    sudo systemctl restart cloudflared
    echo "==> cloudflared direstart ✅"
  fi
else
  echo "!! ${CLOUDFLARED_CONF} tidak ketemu — tambah manual (lihat deploy/cloudflared.md)"
fi

echo
echo "✅ Selesai. Test: curl -s https://${HOSTNAME}/api/health"
echo "   Web test:      https://${HOSTNAME}/"
