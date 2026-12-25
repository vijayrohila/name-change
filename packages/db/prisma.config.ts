import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Load the repo-root .env (npm workspace scripts run with cwd = packages/db).
config({ path: '../../.env', quiet: true });

// Prisma 7: the connection URL lives here (not in schema.prisma).
// `prisma generate` (used by every build, on the server and in CI) and `migrate diff --from-schema`
// need no database, so a missing DATABASE_URL must not stop them. The datasource itself must
// always be present: without it `migrate diff` prints an EMPTY script and no error.
// The placeholder points at a closed port, so migrate/studio fail loudly instead of hitting a real DB.
const url = process.env['DATABASE_URL'] || 'postgresql://unset:unset@127.0.0.1:1/DATABASE_URL_is_not_set';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: { url },
});
