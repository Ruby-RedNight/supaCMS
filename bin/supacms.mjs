#!/usr/bin/env node
import 'tsx/esm';
const { main } = await import('../scripts/cli.ts');
await main();
