---
name: supacms-integrate
description: Connect an application or agent to supaCMS, install the client, wire public delivery and preview routes, and verify the integration. Use for initial setup or framework integration; use the modeling and editing skills for content changes.
---

# Integrate supaCMS

Discover the existing application's framework, CMS origin, and secret configuration first. Distinguish the CMS API from the showcase website and its protected demo gateway. A showcase URL is not a general-purpose CMS origin. Preserve the user's chosen host and framework.

Use the deployed `/openapi.json` for API arguments. For authenticated work, inspect `/v1/agent/context` and current model contracts. Do not assume the example `story` or `page` models exist. Select public reads without credentials; keep management credentials on the application server. Store actual secrets in the project's existing secret mechanism, never in this skill or shared examples.

Install the versioned SDK archive supplied with the release. Do not assume `@supacms/client` is available on npm until the release documentation confirms publication. The package exports the core client, `/server`, `/preview`, `/astro`, `/next`, and `/tanstack`; there is no universal browser management client requirement.

For previews, register the real HTTPS entry URL, exchange the one-use code on the server, and use `createPreviewSession` or the Next adapter. Bind the page's reads to the request's preview perspective, including related entries and assets. Return no-store responses and validate write origins. An invalid or expired preview must not silently render public content. Never serialize preview content into Astro's public build-time content store.

Use the release's SDK README for exact adapter signatures and supported framework versions. The Astro workshop demonstrates the integration but is a trusted local tool without visitor authentication. Do not deploy its editing interface as a public admin application. Rendering structured content is the frontend's responsibility; adding a schema does not add a renderer.

For MCP, install the locally supplied `supacms-mcp` package archive and configure its `supacms-mcp` executable with `CMS_URL` and a scoped `CMS_TOKEN` in the agent client's environment. It needs Node 22+, not a source checkout or tsx; do not assume npm publication. The default editorial profile can load schema, asset, approval and scheduling groups with `discover_cms_tools`; re-list tools after selecting a group. Model contracts refresh without restarting. Use `refresh_cms_schema` explicitly when needed, and restart with a matching package for API contract upgrades. See the MCP package README for exact installation and failure behavior.

Verify public draft isolation, the intended route, related content, and asset access. If previews are in scope, verify live changes, frozen stability, one-use exchange, exit, and expired-session behavior in the actual frontend. Use disposable records for writes within the user's authorized scope. Report which checks ran, which environment they exercised, and remaining configuration. Publishing content and making a deployment public are separate outcomes; preserve the user's requested stage.
