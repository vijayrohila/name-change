# AWS deployment: low-cost plan

Goal: run everything for a small monthly bill at launch, and grow later without rewriting anything.

## Phase 1 (launch): one server

```
                      Internet
                         │
              ┌──────────▼──────────┐   AWS Lightsail (Mumbai, ap-south-1)
              │  Caddy (HTTPS, auto  │   one Linux instance, 2 GB RAM
              │  Let's Encrypt)      │   no Docker: systemd services
              ├──────────┬───────────┤
naamsaathi.com ─► web (Next.js :3000)
api.naamsaathi.com ─► api (NestJS :4000) ──► PostgreSQL 16 (localhost only)
admin.naamsaathi.com ─► static files (Next.js static export)
lawyer.naamsaathi.com ─► static files (Next.js static export)
              └──────────┴───────────┘
                         │
        S3 (private): customer documents + daily DB backups
        SES: emails · SNS: SMS (DLT) · Meta: WhatsApp · Razorpay: payments
```

Why this is cheap:
- **One instance runs everything**: web, API, database and both panels. Lightsail has a fixed monthly price that already includes a static IP, a data-transfer allowance and the disk.
- **Admin and lawyer panels are Next.js static exports**: plain files served by the same Caddy server, so no extra Node process and nothing extra to pay.
- **The database runs on the same server** for now (no managed-DB bill). It is protected by daily backups to S3 and Lightsail snapshots.
- **Customer documents are stored in S3**, not on the server disk. Browsers upload straight to S3 with a pre-signed form, so uploads never pass through (or slow down) the server. Documents are deleted 90 days after an order closes (as the privacy notice promises) by an API retention job, since only the database knows when an order closed.
- **WhatsApp first, SMS second**: messages go on WhatsApp (Meta Cloud API) when it is set up, else by SMS through AWS SNS. Indian SMS needs DLT registration (entity ID, sender ID, templates), which is done on an operator's DLT portal.

### Approximate monthly cost (verify on the AWS pricing pages before buying)

| Item | About |
|---|---|
| Lightsail Linux instance, 2 GB RAM (Mumbai) | ~US$12 |
| S3 (documents + backups, a few GB) | under US$1 |
| SES email | ~US$0.10 per 1,000 emails |
| Route 53 DNS (optional; the domain registrar's DNS is free) | ~US$0.50 |
| **Total** | **about US$13–15 (≈ ₹1,100–1,300) a month** |

SMS (SNS, on the AWS bill), WhatsApp (Meta) and Razorpay are paid per use.

## Phase 2 (when traffic grows): move one piece at a time

1. **Database → managed** (Lightsail managed DB or RDS PostgreSQL). Only `DATABASE_URL` changes.
2. **Bigger instance**, or a second instance behind a Lightsail load balancer.
3. **Admin/lawyer static files → S3 + CloudFront** if you want them off the server.

No code changes are needed for any of these: that is why everything reads its settings from `.env`.

## Security checklist for the server

- Firewall: open only 80 and 443; SSH (22) only from your office IP.
- PostgreSQL listens on **localhost only** (`postgres/naamsaathi.conf`); the firewall has no database port.
- S3 buckets: **Block Public Access ON**, server-side encryption ON. Documents are opened only through short-lived pre-signed URLs from the API.
- A separate IAM user for the app with access to only these two buckets and SES.

### Documents bucket setup (once)

Bucket `naamsaathi-documents` in `ap-south-1`. The files in `s3/` hold the settings; replace the
domain, `ACCOUNT_ID` and `DOCUMENTS_KEY_ID` first.

```bash
B=naamsaathi-documents
aws s3api create-bucket --bucket $B --region ap-south-1 --create-bucket-configuration LocationConstraint=ap-south-1
aws s3api put-public-access-block --bucket $B --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-ownership-controls --bucket $B --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
aws s3api put-bucket-versioning --bucket $B --versioning-configuration Status=Enabled
aws s3api put-bucket-encryption --bucket $B --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"aws:kms","KMSMasterKeyID":"DOCUMENTS_KEY_ID"},"BucketKeyEnabled":true}]}'
# the policy file names naamsaathi-documents: put your bucket's name in. This REPLACES the whole
# bucket policy, so anything added in the console (e.g. a CloudFront read permission) is removed.
aws s3api put-bucket-policy    --bucket $B --policy "$(sed "s/naamsaathi-documents/$B/g" s3/documents-bucket-policy.json)"
aws s3api put-bucket-cors      --bucket $B --cors-configuration file://s3/documents-cors.json
aws s3api put-bucket-lifecycle-configuration --bucket $B --lifecycle-configuration file://s3/documents-lifecycle.json
```

| File | What it does |
|---|---|
| `s3/documents-cors.json` | Only our website may POST uploads from the browser |
| `s3/documents-lifecycle.json` | `incoming/` (uploads never confirmed) emptied after 1 day; deleted documents' old versions gone after 7 days |
| `s3/documents-bucket-policy.json` | Refuses non-HTTPS access, and an upload that asks for encryption other than KMS (one that asks for none gets the bucket's default KMS) |
| `s3/app-iam-policy.json` | The API's only S3 rights: `incoming/*`, `docs/*` (customer documents) and `tasks/*` (lawyers' work) in this bucket, and the bucket's KMS key |
- Secrets live in `.env` on the server (or AWS SSM Parameter Store), never in git.
- Turn on automatic security updates for the OS.
- Daily backup (`backup-db.sh`) + weekly Lightsail snapshot. **Test a restore once a month.**

## Files here

| File | What it is |
|---|---|
| `Caddyfile` | Domains, HTTPS and routing (`/etc/caddy/Caddyfile`) |
| `systemd/naamsaathi-api.service` | The API as a service: restarts on failure, read-only system, 700 MB cap |
| `systemd/naamsaathi-web.service` | The website (Next.js standalone) as a service |
| `postgres/naamsaathi.conf` | PostgreSQL settings: localhost only, slow-query logging, memory for 2 GB |
| `deploy.sh` | Pull `main`, install, build everything, migrate, seed the catalogue, restart, health check |
| `env.deploy.example` | The database owner's password, for `deploy.sh` only |
| `journald/naamsaathi.conf` | Keeps system and application logs 180 days |
| `backup-db.sh` | Daily `pg_dump` → gzip → S3 (run by cron) |
| `s3/` | Documents bucket: CORS, lifecycle, bucket policy, the API's IAM policy |

## Server setup (once, no Docker)

Ubuntu 24.04 LTS on Lightsail (Mumbai), 2 GB RAM. Everything runs as the `naamsaathi` user from
`/srv/naamsaathi`; its home folder is separate (`/home/naamsaathi`), so credentials never land in
the code folder. The API's secrets live in `/srv/naamsaathi/.env` and the database owner's
password in `/srv/naamsaathi/.env.deploy` (only `deploy.sh` reads it), both mode 600; the website gets
its own `/srv/naamsaathi/web.env` with public settings only.

Lightsail servers cannot have an IAM role, so AWS access uses two IAM users with access keys:

| IAM user | Policy | Keys go in |
|---|---|---|
| `naamsaathi-app` | `infra/s3/app-iam-policy.json` (documents bucket, its KMS key, SES from our address only, SMS to phone numbers through SNS) | `.env`: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` |
| `naamsaathi-backup` | `infra/s3/backup-iam-policy.json` (write-only to `backups/db/`) | `/home/naamsaathi/.aws/credentials`, profile `naamsaathi-backup` |

Turn on versioning and Object Lock (30 days) on the backups bucket, so even stolen keys cannot
delete or overwrite a backup.

```bash
# packages: Node.js 24, PostgreSQL 16, Caddy, AWS CLI
sudo apt update && sudo apt install -y postgresql-16 postgresql-contrib caddy git awscli
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs

# app user (home outside the code folder) and code
sudo useradd --system --create-home --home-dir /home/naamsaathi --shell /bin/bash naamsaathi
sudo mkdir -p /srv/naamsaathi && sudo chown naamsaathi:naamsaathi /srv/naamsaathi
sudo -u naamsaathi git clone https://github.com/vijayrohila/name-change.git /srv/naamsaathi
sudo -u naamsaathi cp /srv/naamsaathi/.env.example /srv/naamsaathi/.env          # then fill it in
sudo -u naamsaathi cp /srv/naamsaathi/infra/web.env.example /srv/naamsaathi/web.env   # then fill it in
sudo -u naamsaathi cp /srv/naamsaathi/infra/env.deploy.example /srv/naamsaathi/.env.deploy   # then fill it in
sudo chmod 600 /srv/naamsaathi/.env /srv/naamsaathi/.env.deploy /srv/naamsaathi/web.env
# backup keys (profile naamsaathi-backup), outside the code folder
sudo -u naamsaathi aws configure --profile naamsaathi-backup

# database (UTF-8, needed for Hindi text) with two roles: owner (migrations) and app (rows only)
sudo cp /srv/naamsaathi/infra/postgres/naamsaathi.conf /etc/postgresql/16/main/conf.d/
sudo systemctl restart postgresql
sudo -u postgres createdb --encoding UTF8 --template template0 naamsaathi
# edit the two passwords in roles.sql first, then: app one in .env (DATABASE_URL), owner one in .env.deploy
sudo -u postgres psql -v ON_ERROR_STOP=1 -f /srv/naamsaathi/infra/postgres/roles.sql

# services, HTTPS, first deploy, first admin
sudo cp /srv/naamsaathi/infra/systemd/*.service /etc/systemd/system/ && sudo systemctl daemon-reload
sudo systemctl enable naamsaathi-api naamsaathi-web
sudo cp /srv/naamsaathi/infra/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile
sudo chown -R caddy:caddy /var/log/caddy && sudo systemctl restart caddy   # validate may create the log as root
sudo mkdir -p /etc/systemd/journald.conf.d && sudo cp /srv/naamsaathi/infra/journald/naamsaathi.conf /etc/systemd/journald.conf.d/
sudo systemctl restart systemd-journald
echo 'naamsaathi ALL=(root) NOPASSWD: /usr/bin/systemctl restart naamsaathi-api naamsaathi-web' | sudo tee /etc/sudoers.d/naamsaathi
sudo -u naamsaathi /srv/naamsaathi/infra/deploy.sh
sudo -u naamsaathi bash -c 'cd /srv/naamsaathi && npm run admin:create -w @naamsaathi/api -- --email you@example.com --name "Your Name"'

# daily backup (cron of the naamsaathi user)
sudo -u naamsaathi crontab -l 2>/dev/null; echo '30 3 * * * /srv/naamsaathi/infra/backup-db.sh >> /srv/naamsaathi/backup.log 2>&1' | sudo -u naamsaathi crontab -
```

**Logs** are kept 180 days (CERT-In): web traffic in `/var/log/caddy/access.log` (rotated files
beside it), the applications and system in the journal. They stay on this server: copy them off (for
example with the weekly snapshot) if they must survive losing it. Keep the clock synced
(`timedatectl`).

Updates later: `sudo -u naamsaathi /srv/naamsaathi/infra/deploy.sh`. Logs: `journalctl -u naamsaathi-api -f`.

Check after the first start that settings arrive clean (no comment text inside a value):
`sudo systemctl show naamsaathi-api -p Environment`. Keep the firewall to ports 22, 80 and 443 in
both the IPv4 and IPv6 rules: the API (4000) and website (3000) listen on 127.0.0.1 only.
Protect the `main` branch on GitHub (deploy.sh deploys whatever is on it).

**Virus scan of uploads (optional, needs about 1 GB extra RAM, so a 4 GB plan):**

```bash
sudo apt install -y clamav-daemon clamav-freshclam      # freshclam keeps signatures updated
echo 'TCPSocket 3310' | sudo tee -a /etc/clamav/clamd.conf
echo 'TCPAddr 127.0.0.1' | sudo tee -a /etc/clamav/clamd.conf
sudo systemctl enable --now clamav-freshclam clamav-daemon
# then in .env: CLAMAV_HOST=127.0.0.1  and restart the API
```

Once `CLAMAV_HOST` is set, uploads are refused while clamd is down (fail closed), so keep an eye on
`systemctl status clamav-daemon`.

## Monitoring and alerts

Inside the app (nothing to install): every 15 minutes the API checks the database, bursts of server
errors, failed SMS / email, the nightly clean-up, the payment check, the database backup (the backup
script records each run) and free disk space. A failing check emails every admin (again every 6
hours while it lasts) and a "back to normal" email follows. Admin panel → **System** shows them live.

A server that is down cannot send that email, so add two outside checks (both free):

1. **Lightsail alarms** (Lightsail console → the instance → Metrics): an alarm on *CPU utilization*
   (for example above 90% for 10 minutes) and on *Status check failures*, with email notification.
2. **An uptime monitor** outside AWS (for example UptimeRobot or Better Stack, free plan): check
   `https://api.naamsaathi.com/api/health` (answers `{"status":"ok"}` only when the database answers)
   and `https://naamsaathi.com/` every 5 minutes, alerting the owner by email and SMS.

Test once after setup: stop the API (`sudo systemctl stop naamsaathi-api`) and wait for the uptime
email, then start it again.

Times: PostgreSQL runs in UTC (`infra/postgres/naamsaathi.conf`, and the API asks for UTC on every
connection); dates are shown in India time.

## Local development (Windows, no Docker)

Install PostgreSQL 16 for Windows, create a database `naamsaathi`, copy `.env.example` to `.env`, and set `DATABASE_URL`. XAMPP's MariaDB is not used.
