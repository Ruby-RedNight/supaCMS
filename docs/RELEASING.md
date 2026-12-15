# Prepare and distribute a release

Requires Node.js 22.23.4+ (Node 24 recommended), npm, Python 3 for deterministic tar assembly, and `tar` for clean-install verification. From the source root:

```sh
npm ci
npm ci --prefix packages/client
npm ci --prefix packages/studio
npm run studio:build
npm run release:prepare
npm run release:verify
```

`release:prepare` regenerates OpenAPI/types, runs core and SDK checks, builds the SDK, and writes `dist/release/`. The source archive uses an explicit directory/file allowlist, omits local databases, credentials, dependencies, compiled example output and VCS data, and includes a per-file SHA-256 inventory. Source and agent-kit archives normalize ownership, modes and timestamps. The manifest records artifact hashes and licensing state; it does not declare production readiness.

`release:verify` installs the exact archive into a temporary directory, clears inherited CMS/database/Storage target variables, migrates a new embedded database, verifies draft isolation/publication, and imports the SDK archive from a separate application. It removes its temporary directory afterward. Dependency installation may need registry access. It never changes hosted content.

## Candidate contents

- `supacms-source.tar.gz`: API, migrations, runtime-role SQL, SDK source, tests, docs, skills and local examples.
- `supacms-client-1.1.1.tgz`: installable SDK with framework adapters.
- `supacms-mcp-1.1.1.tgz`: installable MCP stdio launcher (`npm run mcp:pack`).
- `supacms-agent-kit.tar.gz`: complete portable skill folders and recipes.
- `openapi.json`, `release-manifest.json`, `SHA256SUMS`.

The source includes maintainer examples. The empty-project Quickstart and the Studio demo both run without Supabase credentials. Local dogfood scripts require the sibling website and private local Supabase initialization; those are documented in `DOGFOOD.md` and are not a production bootstrap command.

## Distribution

Run `npm run studio:test` with Playwright Chromium. Install the example dependencies under `examples/fieldnotes` and run `npm run test:astro`. Regenerate the Edge bundle with `npm run edge:build` when the API changes. Check the version in the health response, MCP handshake, OpenAPI and all package manifests.

Tag the tested commit, then attach the five manifest artifacts, manifest and checksums to the matching GitHub Release. Distribute only those seven files from the same build. Verify with `shasum -a 256 -c SHA256SUMS`. Keep the existing repository and Sites audience. Registry publication is separate.

Update the website downloads and its OpenAPI reference from that verified build. Update release guides and the Fieldnotes example before deploying the existing Sites project. Do not run `export-site.ts` or `content:refresh` against the live site. Exported files would shadow live content routes.
