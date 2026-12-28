#!/usr/bin/env sh
# Daily PostgreSQL backup to S3. Run on the server by cron as the naamsaathi user, for example:
#   30 3 * * * /srv/naamsaathi/infra/backup-db.sh >> /var/log/naamsaathi/backup.log 2>&1
# Needs: the AWS CLI with the naamsaathi-backup profile (write-only IAM user), and
# S3_BACKUPS_BUCKET + DATABASE_URL in .env.
# Put a lifecycle rule on the bucket to delete backups older than 30 days.
set -eu

ENV_FILE="$(dirname "$0")/../.env"
# read single values; never run the settings file as shell code
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }
S3_BACKUPS_BUCKET="$(env_value S3_BACKUPS_BUCKET)"
DATABASE_URL="$(env_value DATABASE_URL)"
: "${S3_BACKUPS_BUCKET:?set S3_BACKUPS_BUCKET}"
: "${DATABASE_URL:?set DATABASE_URL}"
# the write-only backup user (infra/s3/backup-iam-policy.json), never the app's keys
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
export AWS_PROFILE=naamsaathi-backup

DB_URL="${DATABASE_URL%%\?*}" # psql and pg_dump do not understand Prisma's "?schema=public"

# Tell the health watch how it went (admin panel → System; a missing or failed backup emails the admins).
heartbeat() { # $1 = ok | fail, $2 = short note
  if [ "$1" = ok ]; then col=last_ok_at; else col=last_fail_at; fi
  # sent on stdin so psql fills in :'note' as a safely quoted literal
  printf '%s\n' "INSERT INTO system_heartbeats (key, $col, detail) VALUES ('backup', now(), :'note') ON CONFLICT (key) DO UPDATE SET $col = now(), detail = EXCLUDED.detail;" |
    psql "$DB_URL" -q -X -v ON_ERROR_STOP=1 -v note="$2" >/dev/null 2>&1 || true
}
trap 'heartbeat fail "backup script stopped with an error"; [ -n "${DIR:-}" ] && rm -rf "$DIR"' EXIT

STAMP=$(date -u +%Y-%m-%dT%H%M%SZ)
DIR="$(mktemp -d)"
RAW="$DIR/naamsaathi-${STAMP}.sql"
FILE="$RAW.gz"
# no pipe: sh has no pipefail, and a failed pg_dump must fail the backup
pg_dump --no-owner -f "$RAW" "$DB_URL"
gzip "$RAW"
aws s3 cp "$FILE" "s3://${S3_BACKUPS_BUCKET}/db/${STAMP}.sql.gz" --sse aws:kms
rm -rf "$DIR"
trap - EXIT
heartbeat ok "${STAMP}"
echo "backup ok: ${STAMP}"
