# Install supaCMS 1.1.1

Requires Node.js 22 or newer and npm. Use the source archive from the same release as the SDK. The local API uses embedded PostgreSQL and needs no Supabase account. The Astro workshop is an optional maintainer example and needs the separate local Supabase setup.

## Try the editor first

Run `npm run preview` from the source root with Node.js 22.23.4+ (Node 24 recommended) and npm. For a disposable project with published articles, products and menus, follow the [Studio walkthrough](STUDIO.md). Use one server address for both Studio and the site. To start with your own persistent data, follow the steps below.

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

## Or develop against local Supabase (zero keys)

With Docker and the Supabase CLI, no keys, `.env` file or `--env-file` are needed. The repository includes a root `supabase/config.toml` (with `cms` kept out of PostgREST and `[functions.supacms] verify_jwt = false`). From the repository root, choose:

```sh
# Node API, scheduler and webhooks on http://127.0.0.1:4310
supabase start
npm run dev:supabase
```

```sh
# The Edge Function under the local gateway
supabase start
npm run supabase:init -- --local
supabase functions serve supacms --no-verify-jwt
```

Both read the running stack with `supabase status -o env`. They migrate it, install the restricted `supacms_runtime` role with a local-only password, create the private `cms-assets` bucket, and print a `local-admin` management token once, on first run. The API never connects as `postgres`. Local Supabase Auth JWTs work in both paths once the user has a CMS grant (`POST /v1/identities`). The function is served at `http://127.0.0.1:54321/functions/v1/supacms/`. Pass `--workdir <dir>` to either command when the stack was started elsewhere.

## Or run it inside Supabase

To run with no external server, initialize a Supabase project (local `supabase start` or hosted) with its owner connection string, deploy the Edge Function, and schedule the `pg_cron` tick:

```sh
DATABASE_URL='<owner connection string>' SUPACMS_RUNTIME_PASSWORD='<runtime password>' \
  npm run supabase:init -- --issue-token bootstrap-admin
supabase functions deploy supacms --no-verify-jwt
```

`supabase:init` is idempotent and prints the bootstrap token only when it creates it. See [Run entirely inside Supabase](DEPLOYMENT.md#run-entirely-inside-supabase) for secrets, Storage, Auth admin mapping, `ops/pg-cron-tick.sql`, and optional Realtime broadcasts. This path has been verified locally, not yet on a hosted project.

## Connect a frontend

Install the accompanying SDK archive into your application's directory:

```sh
npm install /absolute/path/to/supacms-client-1.1.1.tgz
```

This release is not yet on npm. See [SDK documentation](../packages/client/README.md) for the core client, Astro loaders, Next preview handlers, and TanStack query options. HTTP works without the SDK. Use server-side credentials for management. Delivery honors each model's `delivery` level: `public` models need no credential, `authenticated` models need a Supabase Auth JWT (`cms.content({ token: userJwt })`), and `private` models need a management credential. `cms.content()` is anonymous by default and never inherits the management token. `content.singleton('settings')` reads a singleton model. Register each deployed preview target using its actual HTTPS entry URL and wire the preview cookie adapter before offering preview links.

### Page URLs

SupaCMS automatically gives public and authenticated entries readable paths on save. An article titled “Life on the trail” gets `/articles/life-on-the-trail`. Use `entry.url` in links. A frontend route handler can look up any published path through the SDK.

```ts
const result = await cms.content().resolve(new URL(request.url).pathname);
if (result.redirect) {
  return Response.redirect(new URL(result.path, request.url), 308);
}
return renderPage(result.entry);
```

Supply your site's `renderPage` function and handle a 404 from the resolver as a missing page. An optional **Page path** field in Studio overrides the generated URL. Use internal entry links in menus to follow path changes automatically.

## Connect an agent

Issue an agent-specific credential through `/v1/credentials`; prefer model-scoped grants and expiration. Copy the desired complete skill folders from [agent-kit](../agent-kit/README.md) into your client's skill directory.

For MCP, build the local artifact with `npm run mcp:pack`, then install `dist/supacms-mcp-1.1.1.tgz` in a consumer directory using `npm install /absolute/path/to/the/archive.tgz`. No source checkout or TypeScript runtime is needed in that directory. Configure the installed command:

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

Clients that support remote MCP can skip the package and connect to `<CMS_URL>/mcp` (Streamable HTTP, stateless) with `Authorization: Bearer <scoped token or Supabase Auth JWT>`, optionally `?profile=full`.

Keep the token in the MCP client's secret/environment setting; the placeholder is not a usable credential. The launcher does not read `.env` from the working directory. See [MCP package documentation](../packages/mcp/README.md) for platform details and verification. The package is locally installable but not published on npm.

The editorial profile starts with ordinary changesets, release review/publication, and previews. Call `discover_cms_tools` to list groups, then supply a group such as `modeling`, `assets`, `approval` or `automation` and re-list tools. This exposes advanced operations without restarting; choosing another group replaces the previous extra group. `CMS_MCP_PROFILE=full` exposes all operations and model-specific create tools. Tool visibility never substitutes for the credential's grant. In the full profile, model schemas refresh on tool listing; in every profile they refresh on explicit `refresh_cms_schema` and model-specific writes, and model changes through MCP refresh immediately. Editorial listings skip the refresh because that profile lists no model-specific tools. Begin with `/v1/agent/context` and the current model contract. See [refresh behavior and limitations](AGENT-BASELINE.md#live-mcp-contract).

## Next steps

[Deploy](DEPLOYMENT.md) when the local installation works. [Launch plan](LAUNCH.md) records the remaining release and hosted acceptance gates. Report the release version, failing request ID, and redacted reproduction when requesting support; do not include tokens or connection strings.
