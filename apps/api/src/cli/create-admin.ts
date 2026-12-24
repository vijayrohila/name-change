/**
 * Creates an admin account from the command line (run on the server or a developer machine):
 *
 *   npm run admin:create -w @naamsaathi/api -- --email admin@naamsaathi.com --name "Ananya Sharma"
 *
 * The password is asked for without showing it. For automation only, ADMIN_PASSWORD may be set
 * in the environment instead (it then never appears in shell history).
 */
import { config as loadDotenv } from 'dotenv';
import { createPrismaClient } from '@naamsaathi/db';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline';
import { loadEnv } from '../config/env.js';
import { CryptoService } from '../core/crypto.service.js';
import { createStaffAccount, StaffAccountExistsError } from '../users/staff-accounts.js';

loadDotenv({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)), quiet: true });

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void };
    let asked = false;
    out._writeToOutput = (s: string) => {
      if (!asked) {
        process.stdout.write(s);
        asked = true;
      } else if (!/[\r\n]/.test(s)) {
        process.stdout.write('*');
      }
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' } } });
  if (!values.email || !values.name) {
    console.error('Usage: npm run admin:create -w @naamsaathi/api -- --email <email> --name "<full name>"');
    process.exit(2);
  }

  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    password = await askHidden('Password (at least 12 characters): ');
    const again = await askHidden('Repeat password: ');
    if (password !== again) {
      console.error('Passwords do not match.');
      process.exit(1);
    }
  }

  const env = loadEnv();
  const db = createPrismaClient(env.DATABASE_URL);
  try {
    const { id } = await createStaffAccount(db, new CryptoService(env), { role: 'ADMIN', email: values.email, name: values.name, password }, { id: null, via: 'cli' });
    console.log(`Admin account created (id ${id}). Log in at the admin panel with this email; a code is sent to it.`);
  } catch (e) {
    if (e instanceof StaffAccountExistsError) console.error(e.message);
    else if (e instanceof Error && e.name === 'ZodError') console.error('Invalid input: check the email, name and password (min 12 characters).');
    else console.error(`Could not create the admin: ${e instanceof Error ? e.name : 'error'}`);
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

await main();
