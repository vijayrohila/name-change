import 'reflect-metadata';
import { config as loadDotenv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';

// Repo-root .env (apps/api/dist/main.js → ../../../.env). Real environment variables win.
loadDotenv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

const env = loadEnv();
const app = await createApp(env);
await app.listen({ port: env.PORT, host: '0.0.0.0' });
