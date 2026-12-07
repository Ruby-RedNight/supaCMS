import { existsSync } from 'node:fs';
import { connect } from '../src/db.js';
import { drainSchedules, startScheduler } from '../src/scheduling.js';
import { processExpiration } from '../src/expiration.js';
import { deliverOne, startWebhooks } from '../src/webhooks.js';
if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.DATABASE_URL) throw new Error('A separate worker requires DATABASE_URL. Embedded development runs workers inside the API process.');
const db = await connect(process.env.DATABASE_URL);
if (process.argv.includes('--once')) {
  try {
    console.log(JSON.stringify(await drainSchedules(db)));
    for(let i=0;i<25;i++) { const result=await processExpiration(db); if(!result)break; console.log(JSON.stringify(result)); }
    if(process.env.WEBHOOK_ENCRYPTION_KEY) for(let i=0;i<25;i++) {
      const result=await deliverOne(db,process.env.WEBHOOK_ENCRYPTION_KEY,(process.env.WEBHOOK_ALLOWED_HOSTS??'').split(','));
      if(!result)break; console.log(JSON.stringify(result));
    }
  } finally { await db.close(); }
} else {
  const worker = startScheduler(db, Number(process.env.SCHEDULER_INTERVAL_MS || 1000));
  const webhooks = startWebhooks(db);
  console.log('supaCMS publication, expiration and webhook workers running');
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal, async () => { await worker.stop(); await webhooks.stop(); await db.close(); process.exit(0); });
}
