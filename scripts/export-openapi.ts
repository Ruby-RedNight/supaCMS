import { writeFile } from 'node:fs/promises';
import { createApp } from '../src/app.js';
import { connect } from '../src/db.js';
const db = await connect();
try {
  const spec = await (await createApp(db).request('/openapi.json')).json();
  await writeFile(new URL('../openapi.json', import.meta.url), `${JSON.stringify(spec, null, 2)}\n`);
  console.log('Exported openapi.json');
} finally { await db.close(); }
