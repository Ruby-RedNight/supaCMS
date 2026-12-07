# supaCMS agent kit

Portable skills and recipes for agents using supaCMS. Pages, menus, articles, and application content are ordinary models. Recipes are examples to adapt, not mandatory built-in types or an installed Website preset.

## Use or share

Copy the desired complete folders under `skills/` into your agent client's skill directory. For Codex, that is `$CODEX_HOME/skills` (normally `~/.codex/skills`). Keep its references and assets alongside `SKILL.md`. Other clients can load the Markdown instructions and linked files directly. These files contain no credentials and do not connect to or mutate a CMS by being installed.

Configure the CMS connection separately: an API origin and scoped management credential, or the supaCMS MCP server. Start with `GET /v1/agent/context`; the deployed API's `/openapi.json` and current model contracts take precedence over sample payloads. Never paste credentials into recipes, content, or prompts intended for sharing.

| Skill | Use for | Recipes |
| --- | --- | --- |
| [supacms-integrate](skills/supacms-integrate/SKILL.md) | Connect an application or agent and wire public/preview reads | SDK installation, framework boundaries, MCP setup, verification |
| [supacms-model-content](skills/supacms-model-content/SKILL.md) | Define or evolve collections and composable content | Embedded/shared content, mixed sections, navigation, settings, automatic/curated listings |
| [supacms-edit-content](skills/supacms-edit-content/SKILL.md) | Discover, patch, review, preview, and publish entries | Stable-key edits, route changes, coordinated releases, conflict recovery |

Example requests:

- “Use supacms-model-content to model a blog page with text, a slideshow, and article listings. Reuse our existing models where possible.”
- “Use supacms-edit-content to insert a slideshow after the introduction, link its last slide to About, and save a draft.”
- “Move About to /company and publish that route change. Verify the navigation resolves to the new address.”
- “Change this page's banner without changing the other pages that use it.”

## Executable examples

[composition.json](skills/supacms-model-content/assets/composition.json) contains component/model request bodies, a draft changeset, and follow-up patch/query bodies. It is a recipe container, **not** an API import format. Its IDs and expected revisions are for a fresh disposable project. Adapt them after discovery in an existing project; never run the whole file blindly.

From a supaCMS source checkout, the local acceptance test loads these exact payloads into an isolated ephemeral database:

```sh
npm run test:recipes
```

It checks model installation, mixed sections, references, schema rejection, draft isolation, stable-key edits, route changes, publication dependencies, and frozen previews. It does not connect to a hosted CMS or demonstrate an LLM success rate. Image upload/rendering and frontend query execution are outside this fixture.

The skills work through existing HTTP or MCP capabilities; this kit does not add server endpoints, auto-install schemas, or supply a frontend renderer.

Compact MCP clients can call `discover_cms_tools` to load an operation group, then re-list tools. Use `refresh_cms_schema` for current authorized model versions and fingerprints; model-specific tools refresh before writes. See [live discovery and recovery](../docs/AGENT-BASELINE.md#live-mcp-contract).
