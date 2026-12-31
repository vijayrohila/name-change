#!/usr/bin/env bash
# Deploys the latest main branch on the server (no Docker):
#   sudo -u naamsaathi /srv/naamsaathi/infra/deploy.sh
# Builds first and restarts only if everything built, so a broken build never takes the site down.
set -euo pipefail
cd /srv/naamsaathi

# The database owner's password lives in its own file, which the services cannot open. Stop before
# touching anything if it is missing, or still sits in the file the API loads.
[ -r .env.deploy ] || { echo "missing /srv/naamsaathi/.env.deploy (see infra/env.deploy.example)"; exit 1; }
! grep -q '^MIGRATE_DATABASE_URL=' .env || { echo "move MIGRATE_DATABASE_URL out of .env into .env.deploy"; exit 1; }

git fetch --quiet origin main
git reset --hard origin/main
# Install first, with no secrets in the environment: no dependency's install script can read them.
npm ci --no-audit --no-fund

# The builds need only the public addresses (the panels bake in API_URL and S3_UPLOAD_ORIGIN).
# Read single values from web.env (never run a settings file as shell code).
setting() { sed -n "s/^$1=//p" web.env | tail -n 1; }
export API_URL="$(setting API_URL)" S3_UPLOAD_ORIGIN="$(setting S3_UPLOAD_ORIGIN)" WEB_URL="$(setting WEB_URL)"

npm run build -w @naamsaathi/shared -w @naamsaathi/db
npm run build -w @naamsaathi/api
npm run build -w @naamsaathi/web
# Next.js standalone output needs its static files next to it
cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static
cp -r apps/web/public apps/web/.next/standalone/apps/web/public
npm run build -w @naamsaathi/admin
npm run build -w @naamsaathi/lawyer

# database changes with the owner role (the running app's role cannot change tables), then the
# catalogue (both safe to repeat). Values read from .env without running it as shell code.
env_value() { sed -n "s/^$1=//p" .env | tail -n 1; }
owner_url="$(sed -n 's/^MIGRATE_DATABASE_URL=//p' .env.deploy | tail -n 1)"
DATABASE_URL="$owner_url" npm run deploy -w @naamsaathi/db
psql "${owner_url%%\?*}" -q -X -v ON_ERROR_STOP=1 -f infra/postgres/grants.sql
DATABASE_URL="$(env_value DATABASE_URL)" npm run catalogue:seed -w @naamsaathi/api

sudo systemctl restart naamsaathi-api naamsaathi-web
sleep 3
curl -fsS http://127.0.0.1:4000/api/health > /dev/null && echo "API ok"
curl -fsS -o /dev/null http://127.0.0.1:3000/ && echo "website ok"
