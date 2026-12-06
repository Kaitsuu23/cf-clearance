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

# 1. Dependencies
if ! command -v pm2 >/dev/null 2>&1; then
  echo "==> PM2 belum ada, install global..."
  npm install -g pm2
fi

# 2. Install deps & build awal (cache warm, biar worker idle)
npm ci

# 3. Mulai app via PM2
pm2 delete "${APP_NAME}" >/dev/null 2>&1 || true
pm2 start "${APP_DIR}/deploy/ecosystem.config.cjs"
pm2 save
pm2 startup systemd -u "$(whoami)" --hp "$HOME" >/dev/null 2>&1 || true

# 4. Cek app hidup lokal
sleep 2
if curl -sf "http://localhost:${PORT}/api/health" >/dev/null; then
  echo "==> App jalan di port ${PORT} ✅"
else
  echo "!! App tidak merespon di port ${PORT}. Cek: pm2 logs ${APP_NAME}"
  exit 1
fi

# 5. Tambahin DNS route (idempotent)
cloudflared tunnel route dns "${TUNNEL_ID}" "${HOSTNAME}" 2>/dev/null \
  && echo "==> DNS route ${HOSTNAME} OK" \
  || echo "==> DNS route sudah ada / gagal manual (cek dashboard)"

# 6. Tambahin ingress kalau belum ada
if [ -f "${CLOUDFLARED_CONF}" ]; then
  if grep -q "${HOSTNAME}" "${CLOUDFLARED_CONF}"; then
    echo "==> Ingress ${HOSTNAME} sudah ada, skip"
  else
    echo "==> Menambahkan ingress rule ke ${CLOUDFLARED_CONF}"
    TMP=$(mktemp)
    # sisipkan sebelum rule fallback 404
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
    echo "==> cloudflared direstart"
  fi
else
  echo "!! ${CLOUDFLARED_CONF} tidak ketemu — tambahkan rule manual (lihat deploy/cloudflared.md)"
fi

echo
echo "Selesai. Tes: curl -s https://${HOSTNAME}/api/health"
