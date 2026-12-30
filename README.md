# NaamSaathi

Online legal name change (affidavit → newspaper ad → Gazette) and everyday legal documents, with live order tracking. English + Hindi.

Product flow and decisions: [docs/FLOW.md](docs/FLOW.md) · Clickable prototype: [prototype/index.html](prototype/index.html)

**Mandatory for every change:** [docs/STANDARDS.md](docs/STANDARDS.md) (security, encryption, SEO, API speed, query optimisation).

## Structure (npm workspaces monorepo)

```
apps/
  web/      Customer website + dashboard    Next.js       naamsaathi.com
  admin/    Admin panel                     Next.js (static export)  admin.naamsaathi.com
  lawyer/   Lawyer panel                    Next.js (static export)  lawyer.naamsaathi.com
  api/      ONE backend for all panels      Node.js (NestJS)         api.naamsaathi.com
            /api/customer/*  /api/admin/*  /api/lawyer/*  (role guards)
packages/
  db/       Prisma schema + migrations (PostgreSQL 16+)
  shared/   Statuses, roles, validation, types shared by API and frontends
  ui/       Theme, components, EN/HI strings
infra/      AWS low-cost deployment (Lightsail + systemd + Caddy + S3 backups; no Docker)
docs/       FLOW.md (product flow and decisions)
prototype/  HTML prototype for client review
```

Three roles only: **Customer, Admin, Lawyer**. Three frontends, one API, one database.

## Stack

| Part | Choice |
|---|---|
| Customer site | Next.js (React, server-rendered for SEO) |
| Admin / lawyer panels | Next.js with static export (served as plain files, no extra server cost) |
| API | Node.js 24 (NestJS framework) |
| Database | PostgreSQL 16+ with Prisma |
| Hosting | AWS Lightsail, Mumbai (see [infra/README.md](infra/README.md)) |
| Files | S3 (private) · Email: SES · SMS: SNS · WhatsApp: Meta Cloud API · Payments: Razorpay |

## Getting started (local, Windows)

1. Node 24 (`.nvmrc`) and PostgreSQL 16 for Windows.
2. `copy .env.example .env` and fill in `DATABASE_URL`.
3. `npm install` at the repo root (installs all workspaces).
4. Apps are scaffolded in the next step; each app's README says what it will contain.

## Branch

Work on `main`. Vercel/AWS deploy from `main`.
