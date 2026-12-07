import { existsSync } from 'node:fs';
import { connect, migrate } from '../src/db.js';
if (existsSync('.env')) process.loadEnvFile('.env');
const db = await connect(process.env.DATABASE_URL, process.env.PGLITE_DIR || '.data');
try { await migrate(db); console.log('supaCMS migrations are up to date.'); }
finally { await db.close(); }
