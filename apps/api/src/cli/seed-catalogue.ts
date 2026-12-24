/**
 * Loads the service catalogue (services + plans) into the database. Safe to run again:
 * existing rows are updated in place.
 *
 *   npm run catalogue:seed -w @naamsaathi/api
 */
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createPrismaClient } from '@naamsaathi/db';
import { seedCatalogue } from '../catalogue/seed.js';

config({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)), quiet: true });

const url = process.env['DATABASE_URL'];
if (!url) {
  console.error('DATABASE_URL is not set (see .env.example).');
  process.exit(1);
}

const db = createPrismaClient(url);
try {
  const n = await seedCatalogue(db);
  console.log(`Catalogue saved: ${n} services.`);
} catch (e) {
  console.error(e instanceof Error ? e.message : 'Seeding failed');
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
