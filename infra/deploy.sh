#!/usr/bin/env bash
# Deploys the latest main branch on the server (no Docker):
#   sudo -u naamsaathi /srv/naamsaathi/infra/deploy.sh
# Builds first and restarts only if everything built, so a broken build never takes the site down.
set -euo pipefail
cd /srv/naamsaathi

git fetch --quiet origin main
git reset --hard origin/main
# settings for the builds too (the admin and lawyer panels bake in API_URL)
set -a; . ./.env; set +a
npm ci --no-audit --no-fund

npm run build -w @naamsaathi/shared -w @naamsaathi/db
npm run build -w @naamsaathi/api
npm run build -w @naamsaathi/web
# Next.js standalone output needs its static files next to it
cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static
cp -r apps/web/public apps/web/.next/standalone/apps/web/public
npm run build -w @naamsaathi/admin
npm run build -w @naamsaathi/lawyer

# database changes, then the catalogue (both safe to repeat)
npm run deploy -w @naamsaathi/db
npm run catalogue:seed -w @naamsaathi/api

sudo systemctl restart naamsaathi-api naamsaathi-web
sleep 3
curl -fsS http://127.0.0.1:4000/api/health > /dev/null && echo "API ok"
curl -fsS -o /dev/null http://127.0.0.1:3000/ && echo "website ok"
