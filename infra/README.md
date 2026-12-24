# AWS deployment: low-cost plan

Goal: run everything for a small monthly bill at launch, and grow later without rewriting anything.

## Phase 1 (launch): one server

```
                      Internet
                         │
              ┌──────────▼──────────┐   AWS Lightsail (Mumbai, ap-south-1)
              │  Caddy (HTTPS, auto  │   one Linux instance, 2 GB RAM
              │  Let's Encrypt)      │   Docker Compose
              ├──────────┬───────────┤
naamsaathi.com ─► web (Next.js :3000)
api.naamsaathi.com ─► api (NestJS :4000) ──► db (PostgreSQL 16, private, not exposed)
admin.naamsaathi.com ─► static files (Next.js static export)
lawyer.naamsaathi.com ─► static files (Next.js static export)
              └──────────┴───────────┘
                         │
        S3 (private): customer documents + daily DB backups
        SES: emails · MSG91: SMS OTP (DLT) · Razorpay: payments
```

Why this is cheap:
- **One instance runs everything**: web, API, database and both panels. Lightsail has a fixed monthly price that already includes a static IP, a data-transfer allowance and the disk.
- **Admin and lawyer panels are Next.js static exports**: plain files served by the same Caddy server, so no extra Node process and nothing extra to pay.
- **The database runs on the same server** for now (no managed-DB bill). It is protected by daily backups to S3 and Lightsail snapshots.
- **Customer documents are stored in S3**, not on the server disk. Browsers upload straight to S3 with a pre-signed form, so uploads never pass through (or slow down) the server. Documents are deleted 90 days after an order closes (as the privacy notice promises) by an API retention job, since only the database knows when an order closed.
- **SMS goes through MSG91** rather than AWS SNS: Indian SMS needs DLT-registered templates, which Indian providers handle more easily and cheaply.

### Approximate monthly cost (verify on the AWS pricing pages before buying)

| Item | About |
|---|---|
| Lightsail Linux instance, 2 GB RAM (Mumbai) | ~US$12 |
| S3 (documents + backups, a few GB) | under US$1 |
| SES email | ~US$0.10 per 1,000 emails |
| Route 53 DNS (optional; the domain registrar's DNS is free) | ~US$0.50 |
| **Total** | **about US$13–15 (≈ ₹1,100–1,300) a month** |

SMS (MSG91) and Razorpay are paid per use and are not AWS bills.

## Phase 2 (when traffic grows): move one piece at a time

1. **Database → managed** (Lightsail managed DB or RDS PostgreSQL). Only `DATABASE_URL` changes.
2. **Bigger instance**, or a second instance behind a Lightsail load balancer.
3. **Admin/lawyer static files → S3 + CloudFront** if you want them off the server.

No code changes are needed for any of these: that is why everything reads its settings from `.env`.

## Security checklist for the server

- Firewall: open only 80 and 443; SSH (22) only from your office IP.
- PostgreSQL is **not** published to the internet (Docker network only).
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
aws s3api put-bucket-policy    --bucket $B --policy file://s3/documents-bucket-policy.json
aws s3api put-bucket-cors      --bucket $B --cors-configuration file://s3/documents-cors.json
aws s3api put-bucket-lifecycle-configuration --bucket $B --lifecycle-configuration file://s3/documents-lifecycle.json
```

| File | What it does |
|---|---|
| `s3/documents-cors.json` | Only our website may POST uploads from the browser |
| `s3/documents-lifecycle.json` | `incoming/` (uploads never confirmed) emptied after 1 day; deleted documents' old versions gone after 7 days |
| `s3/documents-bucket-policy.json` | Refuses non-HTTPS access and any encryption other than KMS |
| `s3/app-iam-policy.json` | The API's only S3 rights: `incoming/*`, `docs/*` (customer documents) and `tasks/*` (lawyers' work) in this bucket, and the bucket's KMS key |
- Secrets live in `.env` on the server (or AWS SSM Parameter Store), never in git.
- Turn on automatic security updates for the OS.
- Daily backup (`backup-db.sh`) + weekly Lightsail snapshot. **Test a restore once a month.**

## Files here

| File | What it is |
|---|---|
| `docker-compose.yml` | Runs caddy + web + api + db on the server |
| `Caddyfile` | Domains, HTTPS and routing |
| `backup-db.sh` | Daily `pg_dump` → gzip → S3 (run by cron) |
| `s3/` | Documents bucket: CORS, lifecycle, bucket policy, the API's IAM policy |

The `web` and `api` Dockerfiles are added when those apps are set up.

## Local development (Windows, no Docker)

Install PostgreSQL 16 for Windows, create a database `naamsaathi`, copy `.env.example` to `.env`, and set `DATABASE_URL`. XAMPP's MariaDB is not used.
