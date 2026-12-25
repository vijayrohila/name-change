#!/usr/bin/env sh
# Daily PostgreSQL backup to S3. Run on the server by cron as the naamsaathi user, for example:
#   30 3 * * * /srv/naamsaathi/infra/backup-db.sh >> /var/log/naamsaathi/backup.log 2>&1
# Needs: the AWS CLI (the server's IAM role), and S3_BACKUPS_BUCKET + DATABASE_URL in .env.
# Put a lifecycle rule on the bucket to delete backups older than 30 days.
set -eu

ENV_FILE="$(dirname "$0")/../.env"
# shellcheck disable=SC1090
set -a; . "$ENV_FILE"; set +a
: "${S3_BACKUPS_BUCKET:?set S3_BACKUPS_BUCKET}"
: "${DATABASE_URL:?set DATABASE_URL}"

STAMP=$(date -u +%Y-%m-%dT%H%M%SZ)
FILE="$(mktemp -d)/naamsaathi-${STAMP}.sql.gz"
# pg_dump does not understand Prisma's "?schema=public" parameter
pg_dump --no-owner "${DATABASE_URL%%\?*}" | gzip > "$FILE"
aws s3 cp "$FILE" "s3://${S3_BACKUPS_BUCKET}/db/${STAMP}.sql.gz" --sse aws:kms
rm -f "$FILE"
echo "backup ok: ${STAMP}"
