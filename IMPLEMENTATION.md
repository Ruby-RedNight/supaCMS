# API expansion implementation checklist

User authorized all API recommendations and website update. Reference/link integrity is the first priority. Ingestion remains a separate client. Keep old API compatibility and add unit/integration tests throughout.

- [x] Internal/external links, routes, redirects, safe preview reference expansion
- [x] Portable Text-compatible rich text, stable keyed blocks, atomic patches
- [x] Filter/sort/select/count/search query API with bounded expansion
- [x] Supabase JWT identity mapping, ownership and field permissions, runtime role
- [x] Locales, translation groups and explicit fallback
- [x] Archive/restore, history/audit/release discovery
- [x] Content migration proposals and portable environment export/import
- [x] Asset families, usage/dedup discovery, pending upload cleanup
- [x] Trusted hooks for validation/normalization/computed fields
- [x] ETags/cache policy, event subscriptions/invalidation, limits and observability
- [x] Model-derived types and MCP schemas
- [x] Hosted verification harness/documented operator configuration
- [x] Updated website/demo references and feature breakdown, deployment

Production verification requiring a real Supabase project must be distinguished from implemented integration and local tests. Do not invent credentials, claim hosted database coverage, or silently replace Supabase with another persistence layer.

Completed verification: 191 core tests, 41 website tests, TypeScript checks and website production build passed. Showcase and CMS-linked Fieldnotes demo published to the existing owner-private site on 2026-09-08. Hosted Supabase staging verification remains operator-dependent, as documented.
