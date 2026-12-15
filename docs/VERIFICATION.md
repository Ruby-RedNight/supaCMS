# Historical release-preparation verification

This archived record predates the MIT release. For the current candidate see [developer preview checks](PREVIEW.md) and [release verification](RELEASING.md).


> Historical planning and verification notes. For 1.1.0, see the [current capabilities](CAPABILITIES.md), [release notes](../CHANGELOG.md) and [Studio walkthrough](STUDIO.md).

September 14, 2026. Candidate: 0.1.0, unreleased developer preview. These results concern local source/release preparation, not hosted certification. The current artifact hashes are in `dist/release/SHA256SUMS` after rebuilding.

| Check | Result |
| --- | --- |
| Core TypeScript and API/unit suite | Passed, 208 tests, including four new readiness/showcase tests |
| SDK build, adapters and framework type fixtures | Passed, five adapter tests |
| Source archive integrity | Complete allowlisted source, per-file hashes, migration 008, SDK, preview modules, three skills, and Astro example included |
| Clean source installation | Passed from temporary extraction with fresh npm install, empty-database migration, draft isolation, exact publication and public SDK reads |
| SDK archive consumer | Passed standalone installation/imports; release verifier covers all six exports |
| Integration skill | Passed the skill-creator frontmatter/name validator |
| Website | Existing 82 tests and typecheck passed during the preceding audit; website source/public downloads were not changed by preparation |
| Docker image | Not built: default Docker socket absent; existing forwarded socket unavailable even with approved access |
| Hosted Supabase/website | Not rerun or changed; staging target, runtime configuration and acceptance remain pending |
| Browser/visual preview flows | Not rerun in this preparation; hosted consumer acceptance remains pending |

The existing npm cache was not writable in this environment. Packaging and clean-install checks used `/tmp/supacms-release-npm-cache`; required registry access was used only to install dependencies. Validation ran against disposable embedded data, not local dogfood or hosted content.

Reproduce with `npm run release:prepare` and `npm run release:verify`; the latter also starts the released API and checks persistent content through its real HTTP entrypoint. Use a writable npm cache if required by your environment. Run the pending [launch gates](LAUNCH.md) before public release. Licensing remains unresolved; these artifacts are preparation candidates and have not been published.
