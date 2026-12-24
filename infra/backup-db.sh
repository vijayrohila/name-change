#!/usr/bin/env sh
# Daily PostgreSQL backup to S3. Run on the server by cron, for example:
#   30 2 * * * /opt/naamsaathi/infra/backup-db.sh >> /var/log/naamsaathi-backup.log 2>&1
# Needs: docker, the AWS CLI (configured for the app's IAM user), and S3_BACKUPS_BUCKET set.
# Put a lifecycle rule on the bucket to delete backups older than 30 days.
set -eu

: "${S3_BACKUPS_BUCKET:?set S3_BACKUPS_BUCKET}"
STAMP=$(date -u +%Y-%m-%dT%H%M%SZ)
FILE="/tmp/naamsaathi-${STAMP}.sql.gz"
COMPOSE="docker compose -f $(dirname "$0")/docker-compose.yml"

$COMPOSE exec -T db pg_dump -U naamsaathi -d naamsaathi --no-owner | gzip > "$FILE"
aws s3 cp "$FILE" "s3://${S3_BACKUPS_BUCKET}/db/${STAMP}.sql.gz" --sse AES256
rm -f "$FILE"
echo "backup ok: ${STAMP}"
