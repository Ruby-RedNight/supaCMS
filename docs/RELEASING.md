# Prepare and distribute a release

Requires Node.js 22+, npm, Python 3 for deterministic tar assembly, and `tar` for clean-install verification. From the source root:

```sh
npm ci
npm ci --prefix packages/client
npm run release:prepare
npm run release:verify
```

`release:prepare` regenerates OpenAPI/types, runs core and SDK checks, builds the SDK, and writes `dist/release/`. The source archive uses an explicit directory/file allowlist, omits local databases, credentials, dependencies, compiled example output and VCS data, and includes a per-file SHA-256 inventory. Source and agent-kit archives normalize ownership, modes and timestamps. The manifest records artifact hashes and licensing state; it does not declare production readiness.

`release:verify` installs the exact archive into a temporary directory, clears inherited CMS/database/Storage target variables, migrates a new embedded database, verifies draft isolation/publication, and imports the SDK archive from a separate application. It removes its temporary directory afterward. Dependency installation may need registry access. It never changes hosted content.

## Candidate contents

- `supacms-source.tar.gz`: API, migrations, runtime-role SQL, SDK source, tests, docs, skills and local examples.
- `supacms-client-1.0.1.tgz`: installable SDK with framework adapters.
- `supacms-mcp-1.0.1.tgz`: installable MCP stdio launcher (`npm run mcp:pack`).
- `supacms-agent-kit.tar.gz`: complete portable skill folders and recipes.
- `openapi.json`, `release-manifest.json`, `SHA256SUMS`.

The source includes maintainer examples, but only the empty-project Quickstart is standalone. Local dogfood scripts require the sibling website and private local Supabase initialization; those are documented in `DOGFOOD.md` and are not a production bootstrap command.

## Before distribution

The MIT `LICENSE` and `LICENSE-NOTICE.md` are already in the root, SDK and MCP packages, and each `package.json` declares `"license": "MIT"`. Set package repository metadata and rebuild. Choose the public repository and support destination. Test the portable image and the hosted acceptance matrix separately. Use a tag and release notes to make this exact candidate identifiable; do not overwrite a released version with different bytes.

The existing website download is intentionally untouched during local preparation. Its current archive predates migration 008, SDK packaging and the agent kit. After staging passes, copy the verified release assets into the website's `public/downloads`, update the download links and published CMS documentation, and deploy through the existing Sites project. Do not run `export-site.ts` or the legacy `content:refresh` utility on the live site; their files would shadow live content routes.

CI should execute `npm ci`, client `npm ci`, `npm run release:prepare`, and `npm run release:verify` on a clean Node 22+/Python 3 runner, then retain the archives as build artifacts. Add browser checks and hosted staging checks as separate jobs with deliberately scoped secrets. Register/publish the npm package only after selecting its scope owner; the local npm archive is already a supported installation route.
