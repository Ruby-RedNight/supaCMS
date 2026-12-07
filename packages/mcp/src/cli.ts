#!/usr/bin/env node
import {readFile} from 'node:fs/promises';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {createMcpServer} from '../../../src/mcp.js';
import {SupaCMS} from '../../../src/sdk.js';

// Credentials come only from the agent host's environment, never a random cwd's .env.
// Stdout belongs exclusively to MCP JSON-RPC.
async function main(){
 const url=process.env.CMS_URL,token=process.env.CMS_TOKEN;
 const profile=process.env.CMS_MCP_PROFILE??'editorial';
 if(!url||!token)throw Error('Set CMS_URL and a scoped CMS_TOKEN in the MCP client environment.');
 if(!['editorial','full'].includes(profile))throw Error('CMS_MCP_PROFILE must be editorial or full.');
 let parsed:URL;
 try{parsed=new URL(url);}catch{throw Error('CMS_URL must be a valid HTTP(S) API URL.');}
 if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash)throw Error('CMS_URL must be HTTP(S) without credentials, query or fragment.');
 const spec=JSON.parse(await readFile(new URL('../../../openapi.json',import.meta.url),'utf8'));
 const server=createMcpServer(spec,new SupaCMS(url,token),[],{profile:profile as 'editorial'|'full'});
 await server.connect(new StdioServerTransport());
}
main().catch(error=>{
 // Known configuration errors contain no supplied values. Avoid printing stacks,
 // environment or arbitrary transport errors that might contain credentials.
 const message=error instanceof Error && /^(Set CMS_URL|CMS_MCP_PROFILE must|CMS_URL must)/.test(error.message)?error.message:'Unable to start supaCMS MCP. Check installation and configuration.';
 console.error(message);process.exitCode=1;
});
