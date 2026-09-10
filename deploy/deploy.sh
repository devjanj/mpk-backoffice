#!/usr/bin/env bash
# Deploys the app to the VPS: syncs the working tree, installs deps,
# applies the Prisma schema, builds, and restarts the systemd service.
set -euo pipefail

SERVER="${MPK_SERVER:-root@134.209.29.101}"
APP_DIR="/opt/mpk-backoffice"

cd "$(dirname "$0")/.."

echo "==> Syncing sources to $SERVER:$APP_DIR"
rsync -az --delete \
    --exclude node_modules \
    --exclude .next \
    --exclude .git \
    --exclude '.env*' \
    --exclude tsconfig.tsbuildinfo \
    ./ "$SERVER:$APP_DIR/"

echo "==> Installing, migrating, building on the server"
ssh "$SERVER" "set -euo pipefail
    cd $APP_DIR
    npm ci
    npx prisma db push --skip-generate
    npx prisma generate
    # 2GB droplet: stop the app to free memory for the build, and give node a
    # larger heap (backed by swap) so the build doesn't OOM
    systemctl stop mpk-backoffice || true
    NODE_OPTIONS='--max-old-space-size=2048' npm run build
    systemctl restart mpk-backoffice
    sleep 2
    systemctl is-active mpk-backoffice
"

echo "==> Deployed. Health check:"
ssh "$SERVER" "curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/login"
