import 'reflect-metadata';
import { config as loadDotenv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';

// Repo-root .env (apps/api/dist/main.js → ../../../.env). Real environment variables win.
loadDotenv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

const env = loadEnv();
const app = await createApp(env);
// Caddy on the same server is the only client: the port is never reachable from outside.
await app.listen({ port: env.PORT, host: env.API_HOST });
