import { existsSync } from 'node:fs';
import { connect } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import { id } from '../src/validation.js';
if (existsSync('.env')) process.loadEnvFile('.env');
const name = id(process.argv[2] || 'local-admin');
const grants = (process.argv[3] || 'admin').split(',');
const db = await connect(process.env.DATABASE_URL, process.env.PGLITE_DIR || '.data');
try {
  const token = await db.transaction(tx => issueToken(tx, name, grants));
  console.log(`Created ${name} (${grants.join(', ')}). Store this token; only its hash is retained.`);
  console.log(token);
} finally { await db.close(); }
