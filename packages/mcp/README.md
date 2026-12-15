# SupaCMS MCP

A Node 22+ stdio launcher for the agent-first CMS. The package contains compiled JavaScript and the API contract; consumers do not need the CMS source checkout or `tsx`.

Version 1.1.1, MIT licensed (see [license notice](LICENSE-NOTICE.md)). It is locally installable and not yet published on npm.

## Install the local artifact

From the CMS checkout run `npm run mcp:pack`. In a separate consumer directory:

```sh
npm install /absolute/path/to/supacms-mcp-1.1.1.tgz
```

Configure your MCP client with the installed executable:

```json
{
  "mcpServers": {
    "supacms": {
      "command": "/absolute/path/to/consumer/node_modules/.bin/supacms-mcp",
      "env": {
        "CMS_URL": "https://cms.example.com",
        "CMS_TOKEN": "YOUR_SCOPED_TOKEN",
        "CMS_MCP_PROFILE": "editorial"
      }
    }
  }
}
```

On Windows use the installed `supacms-mcp.cmd` shim, or launch `node` with the installed `@supacms/mcp/dist/packages/mcp/src/cli.js` as its argument. Windows execution is not yet verified.

Supply credentials through your client's secret/environment configuration. The launcher never reads `.env` from the consumer's working directory. Stdout contains only MCP messages; startup errors go to stderr without credential values. `CMS_URL` may include an API base path but no embedded credentials, query or fragment. An unavailable API does not prevent the stdio handshake: subsequent discovery returns structured refresh errors, and calls enforce live authorization.

`editorial` is the default. Call `discover_cms_tools` to select groups such as `modeling`, `assets`, `approval` or `automation`, then re-list tools. `full` exposes every API operation under its semantic tool name (for example `create_model`, `publish_entry`, `schedule_release`) and authorized model-specific `create_content_<model>` tools. Write tools accept an optional `idempotency_key`; omit it and a fresh key is generated per call, or supply one to retry deterministically. To connect without a local process, point a Streamable HTTP MCP client at the API's `/mcp` endpoint instead. Invalid profile values fail at startup.

Model discovery refreshes on listing (full profile only; editorial lists no model-specific tools), explicit `refresh_cms_schema`, model-specific writes and MCP schema mutations. Fixed HTTP contracts are packaged with this version; install a matching new package when upgrading the API contract. Tool visibility never grants authority.

## Verify locally

From the source checkout, `npm run mcp:verify` packs, installs into a temporary consumer directory, starts an isolated in-memory CMS on loopback, and connects through real stdio. It verifies discovery, same-session model creation, draft persistence, permission failures and configuration-error redaction. It removes its temporary directory and closes its processes/database afterward. It never reads saved project credentials or uses a hosted database.

## Propose a page edit

Start with the agent context and use discovery to find the entry structure and contract operations permitted by your token. Preserve block keys during reorders. Submit a changeset, validate it and share its ID with a reviewer. In Studio, open Reviews and choose Preview proposed page on a supported demo entry. Reviewers can accept individual edits together as a draft. Publication requires a separate grant and an exact revision.
