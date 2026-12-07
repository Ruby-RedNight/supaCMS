import { startWebhooks } from './webhooks.js';
import { serve } from '@hono/node-server';
import { existsSync } from 'node:fs';
import { connect } from './db.js';
import { createApp } from './app.js';
import { startScheduler } from './scheduling.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const db = await connect(process.env.DATABASE_URL, process.env.PGLITE_DIR || '.data');
const app = createApp(db);
const webhooks = startWebhooks(db);
const scheduler = process.env.SCHEDULER_ENABLED === 'false' ? undefined : startScheduler(db, Number(process.env.SCHEDULER_INTERVAL_MS || 1000));
const server = serve({ fetch: app.fetch, port: Number(process.env.PORT || 4310), hostname: process.env.HOST || '127.0.0.1' }, info => {
  console.log(`supaCMS API listening on port ${info.port}; contract: /openapi.json`);
});
for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => server.close(async () => { await scheduler?.stop(); await webhooks.stop(); await db.close(); process.exit(0); }));
