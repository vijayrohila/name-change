# NaamSaathi: instructions for coding sessions

Read these before writing code:
- `docs/STANDARDS.md`: **mandatory** security, encryption, SEO, API performance and query-optimisation rules. Every change must pass its "Definition of done" checklist.
- `docs/FLOW.md`: product flow, roles (Customer, Admin, Lawyer only), statuses, data model, DPDP consent.
- `README.md`: monorepo layout and stack.

Key rules in short:
- Customer personal data is encrypted at field level (AES-256-GCM, KMS-managed keys) and looked up by blind index. Documents go only in private S3 behind short-lived pre-signed URLs.
- Every API route has a role guard, and every query has an ownership filter (customerId / lawyerId). Lawyers never receive the customer's email or payments; the address and mobile only at a step that collects or sends papers by courier.
- Every public page of `apps/web` is server-rendered and has unique metadata, a canonical, one `h1`, JSON-LD, `hreflang` (en-IN / hi-IN) and a sitemap entry. Private pages are `noindex`.
- Queries select only the needed columns, use indexes, avoid N+1, use keyset pagination, and are checked with `EXPLAIN`. Never build SQL from strings.
- Money is in integer paise; time is `timestamptz`.
- Stack: Next.js (web, admin, lawyer; admin and lawyer as static exports), NestJS (Fastify) API, PostgreSQL 16 + Prisma, AWS Lightsail Mumbai + S3. Work on branch `main`.
- Communicate with the owner in Hinglish.
