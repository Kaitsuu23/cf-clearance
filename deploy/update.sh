#!/usr/bin/env bash
# Update app di VPS: git pull + restart PM2
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

sudo git pull
pm2 restart cf-clearance --update-env
pm2 logs cf-clearance --lines 20 --nostream
