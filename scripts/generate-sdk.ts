import { readFile, writeFile } from 'node:fs/promises';
import openapiTS, { astToString } from 'openapi-typescript';
const spec=JSON.parse(await readFile(new URL('../openapi.json',import.meta.url),'utf8'));
await writeFile(new URL('../packages/client/src/generated-api.ts',import.meta.url), '// Generated from openapi.json. Run npm run sdk:generate.\n'+astToString(await openapiTS(spec)));
console.log('Generated TypeScript API types');
