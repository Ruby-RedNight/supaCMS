import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { connect } from '../src/db.js';
import { createShowcase } from '../src/showcase.js';

if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.DATABASE_URL) throw new Error('The hosted showcase bridge requires DATABASE_URL');
const db = await connect(process.env.DATABASE_URL);
const app = createShowcase(db, {
  key: process.env.SHOWCASE_GATEWAY_KEY ?? '',
  sessionsEnabled: process.env.SHOWCASE_SESSIONS_ENABLED === 'true',
});
const server = serve({ fetch: app.fetch, hostname: process.env.HOST || '127.0.0.1', port: Number(process.env.PORT || 4313) });
console.log('Showcase bridge running; run the API or a separate worker for scheduled jobs');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(async () => { await db.close(); process.exit(0); }));
