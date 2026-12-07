# Install the developer preview

Requires Node.js 22 or newer and npm. Use the source archive from the same release as the SDK. The local API uses embedded PostgreSQL and needs no Supabase account. The Astro workshop is an optional maintainer example and needs the separate local Supabase setup.

## Start an empty project

Extract `supacms-source.tar.gz` and open its `supacms` directory:

```sh
npm ci
npm run migrate
npm run token -- local-admin admin
npm start
```

Store the printed management token privately. `http://127.0.0.1:4310/ready` should return HTTP 200. Data persists in `.data/`. Stop the server before running another database command against that embedded directory. `npm run demo` instead starts a disposable preview lab on port 4311.

Follow the create-model, create-entry, and exact-revision publication example in [README](../README.md#example). Verify an unpublished entry returns 404 from `/v1/content/{id}`, then publish and check its exact revision. Editing a draft must not alter the public revision.

## Connect a frontend

Install the accompanying SDK archive into your application's directory:

```sh
npm install /absolute/path/to/supacms-client-0.1.0.tgz
```

This release is not yet on npm. See [SDK documentation](../packages/client/README.md) for the core client, Astro loaders, Next preview handlers, and TanStack query options. HTTP works without the SDK. Use server-side credentials for management; public delivery needs no credential. Register each deployed preview target using its actual HTTPS entry URL and wire the preview cookie adapter before offering preview links.

## Connect an agent

Issue an agent-specific credential through `/v1/credentials`; prefer model-scoped grants and expiration. Copy the desired complete skill folders from [agent-kit](../agent-kit/README.md) into your client's skill directory.

For MCP, build the local artifact with `npm run mcp:pack`, then install `dist/supacms-mcp-0.1.0.tgz` in a consumer directory using `npm install /absolute/path/to/the/archive.tgz`. No source checkout or TypeScript runtime is needed in that directory. Configure the installed command:

```json
{
  "mcpServers": {
    "supacms": {
      "command": "/absolute/path/to/consumer/node_modules/.bin/supacms-mcp",
      "env": {
        "CMS_URL": "http://127.0.0.1:4310",
        "CMS_TOKEN": "YOUR_SCOPED_TOKEN",
        "CMS_MCP_PROFILE": "editorial"
      }
    }
  }
}
```

Keep the token in the MCP client's secret/environment setting; the placeholder is not a usable credential. The launcher does not read `.env` from the working directory. See [MCP package documentation](../packages/mcp/README.md) for platform details and verification. The package is locally installable but not published on npm.

The editorial profile starts with ordinary changesets, release review/publication, and previews. Call `discover_cms_tools` to list groups, then supply a group such as `modeling`, `assets`, `approval` or `automation` and re-list tools. This exposes advanced operations without restarting; choosing another group replaces the previous extra group. `CMS_MCP_PROFILE=full` exposes all operations and model-specific create tools. Tool visibility never substitutes for the credential's grant. Model schemas refresh on listing, explicit `refresh_cms_schema`, and model-specific writes; model changes through MCP also refresh immediately. Begin with `/v1/agent/context` and the current model contract. See [refresh behavior and limitations](AGENT-BASELINE.md#live-mcp-contract).

## Next steps

[Deploy](DEPLOYMENT.md) when the local installation works. [Launch plan](LAUNCH.md) records the remaining release and hosted acceptance gates. Report the release version, failing request ID, and redacted reproduction when requesting support; do not include tokens or connection strings.
