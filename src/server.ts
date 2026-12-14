import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { connect } from './db.js';
import { createApp, parseAllowedOrigins } from './app.js';
import { attachCollaboration } from './collaboration.js';
import { startScheduler } from './scheduling.js';
import { startWebhooks } from './webhooks.js';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

const db = await connect(process.env.DATABASE_URL, process.env.PGLITE_DIR || '.data');
const rateLimitStore = process.env.API_RATE_LIMIT_STORE === 'database' ? 'database' : 'memory';
const app = createApp(db, { rateLimitStore });
const webhooks = startWebhooks(db);
const scheduler =
  process.env.SCHEDULER_ENABLED === 'false'
    ? undefined
    : startScheduler(db, Number(process.env.SCHEDULER_INTERVAL_MS || 1000));

const server = serve(
  {
    fetch: app.fetch,
    port: Number(process.env.PORT || 4310),
    hostname: process.env.HOST || '127.0.0.1',
  },
  info => {
    console.log(`supaCMS API listening on port ${info.port}; contract: /openapi.json`);
  },
);

const closeCollaboration = attachCollaboration(server, db, { origins: parseAllowedOrigins() });
let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  const forceExit = setTimeout(() => {
    console.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 15_000);
  forceExit.unref();

  try {
    closeCollaboration();
    const closeServer = new Promise<void>((resolve, reject) => {
      server.close(err => (err ? reject(err) : resolve()));
      if ('closeIdleConnections' in server && typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
    });
    await Promise.all([closeServer, scheduler?.stop(), webhooks.stop()]);
    await db.close();
    process.exit(0);
  } catch (error) {
    console.error('Graceful shutdown failed', error);
    process.exit(1);
  }
}

for (const event of ['SIGINT', 'SIGTERM']) {
  process.on(event, () => {
    void shutdown();
  });
}
