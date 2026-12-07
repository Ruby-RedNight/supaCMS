# Supa Preview: a small tool that plugs into the site

Status: proposed implementation plan, September 9, 2026. The headless preview API and SDK are implemented; the frontend tool described here is not built yet. Keep intelligence, automated editing, and publishing out of this phase.

## Product decision

Put a compact preview dock on the actual site. Open a preview link, land on the intended page, and see its draft content in the site's real layout. The dock explains which preview is open and handles refresh and exit. Navigation stays inside the site, using the same preview session.

The first version should feel like a browser utility: small, fast, and easy to dismiss or expand. Start with a charcoal rounded dock, a clear live/frozen badge, restrained motion, and readable text. It should not require a dashboard or surround the site with an application shell.

Suggested initial appearance:

```text
[ Supa Preview  • Live ]  [ Refresh ]  [ Pause ]  [ Details ]  [ Exit ]
```

On a narrow screen, collapse into a compact status button and a sheet of controls. Respect the device safe area, allow top/bottom placement, and keep touch targets and keyboard focus clear. Public visitors should receive neither the dock nor its preview polling.

## The viewer experience

1. Open a launch link created through the CMS API or an authorized integration.
2. The site's callback exchanges the code server-side and redirects to the draft's route. A newly created page can have a draft-only route.
3. The dock displays **Live preview** or **Frozen preview**, with a page label when the application provides one.
4. In live mode, a watched content change refreshes the page or calls the framework's refresh hook. Show “Updating…” briefly, then the latest successful refresh time.
5. Pause stops automatic refresh; manual Refresh remains available. Site integrations can defer a refresh when it would interrupt an interactive task.
6. Details shows mode, expiry, root content, and a release label when available. Revision identifiers belong in optional technical details, not the main toolbar.
7. Exit clears the preview cookie through a same-origin POST and returns to the published site.

Frozen previews keep their content stable. Refresh reloads the same snapshot, not current drafts. Live/frozen is a status, not a toggle: changing the mode requires a newly authorized preview session. Do not offer “Share” by copying the consumed launch URL; reusable sharing needs a separate future design.

## Integration: one package, two small parts

Proposed package name: `@supacms/preview` (not yet published).

**Server export:** framework-neutral Fetch `Request`/`Response` handlers built on the existing `createPreviewSession` and `SupaCMS` clients. The host application registers one route prefix and uses the perspective-bound content client in its data loaders.

**Browser export:** a lightweight custom element plus `mountPreview()` helper, with no required React/Vue dependency. Use Shadow DOM to isolate the dock's styles from host-site CSS. Bundle it with the host application; support a same-origin external stylesheet for sites with restrictive Content Security Policy. Shadow DOM provides style encapsulation, not a security boundary. [MDN: Using shadow DOM](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM)

A future integration should need roughly these three changes:

1. Configure the CMS connection and trusted application origin; register the preview callback once.
2. Mount the server handlers and replace public-only reads with `preview.content(request)` in the site's content loaders.
3. Render the browser component only when the server has established a valid preview session; provide a refresh callback and the entries used by the page.

This cannot be a script that magically previews an arbitrary static site. The site must load content through the selected CMS perspective. A purely static site needs a separate dynamic preview renderer or a preview build. Start with the existing server-rendered example application, then prove portability with a minimal plain-HTML/Fetch-server fixture.

## Minimal server bridge

The route prefix is configurable; these names illustrate the contract:

| Site endpoint | Responsibility | Existing CMS capability |
| --- | --- | --- |
| `GET /api/preview/enter?code=…` | Exchange code, set cookie, redirect to the visible route | Session exchange and context |
| `GET /api/preview/context` | Return allowlisted display state; 401 if no active session | Preview context |
| `POST /api/preview/version` | Return the fingerprint for a bounded set of watched IDs | Scoped preview version |
| `POST /api/preview/exit` | Clear browser session and redirect | Existing server adapter |

Do not expose a generic CMS forwarding endpoint. These handlers have fixed purposes and accept only documented parameters. Management credentials, preview bearer credentials, and the dogfood gateway key stay on the server. The browser only sends its HttpOnly cookie to its own origin. Enforce same-origin checks on POSTs and use `no-store` on the handlers, preview HTML, and any preview data responses.

The existing cookie adapter handles entry and exit. New work is the context/version bridge, rendering integration, a small browser controller, and packaging. The core CMS does not need another session model or another credential type.

## Refresh behavior and runtime compatibility

The browser polls the site's short-lived version handler; each server request makes one bounded CMS check. Do not run a permanent `subscribe()` loop inside a Cloudflare Worker request. That matters for the existing Sites-hosted example, whose server runs on Workers.

Start with a two-second interval while a live preview is visible. Pause polling in hidden tabs, stop on unmount, and check immediately when the tab becomes visible again. Use the Page Visibility API rather than a timer that keeps running in the background. [MDN: Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API)

The page loader supplies the root and relevant included-reference IDs, capped at the API's 100-entry watch limit. After navigation or refresh, replace that list with the new page's dependencies. The first fingerprint establishes a baseline; it should not cause a reload loop. Existing arbitrary collection queries do not have automatic membership subscriptions: provide manual refresh in v1 and document this boundary. Do not send a misleading “fully up to date” claim for untracked collection membership.

Default refresh uses a full page reload, preserving scroll where possible. Framework adapters can provide a route refresh callback. The browser controller deduplicates in-flight polls and refreshes, handles 429/server failures with backoff, and honors `Retry-After` when supplied. Frozen mode skips content-change polling; check session validity on resume and before manual refresh, with a local expiry timer for the displayed session.

## State model

| State | Dock behavior |
| --- | --- |
| Live, current | Live badge; automatic refresh enabled |
| Live, paused | Paused label; manual Refresh available |
| Updating | One in-flight refresh; retain current content until ready |
| Frozen | Frozen badge; explain that newer edits are excluded |
| Temporarily disconnected | Keep displayed content, show reconnecting, retry with backoff |
| Expired or revoked | Stop refresh; explain session ended; provide Exit |
| Invalid or unavailable route | Show the site's preview error state; never silently switch to published content |

Do not reload into public content after the preview context check reports an ended session. If the cookie expires between that check and rendering, the application must detect the attempted preview refresh and show an ended-session state. Use a non-authorizing preview-navigation marker for that request; it must never grant access or contain a credential. Ordinary public visits remain public.

## The example application

Use Fieldnotes as the first consumer, with the dock isolated in its own package so it is not a Fieldnotes-only feature. Demonstrate:

- A published article with a newer draft: open preview, change the draft through the existing API, see it refresh, and confirm public content stays unchanged.
- A draft-only article route with a published author and private assets resolved through the same preview session.
- A frozen release preview that stays unchanged after further edits.
- Navigation between an article and its visible related records without losing the preview context.
- Pause/resume, exit, an expired session, and a temporary connection failure.

Use disposable preview-demo content and explicit preview targets. Keep editorial writes in the existing API/example workflow; the dock only previews. Do not modify the existing site's public content merely to demonstrate refresh.

## Build sequence

**1. Server integration.** Add and test the context/version bridge, expose the minimal render state, connect the existing cookie adapter, and wire the example application's data loaders. Confirm draft routes, references, assets, cookie behavior, and cache boundaries before styling the dock.

**2. Browser dock.** Implement the custom element, controller, accessible controls, pause/manual refresh, hidden-tab behavior, reconnection, and ended-session states. Add the refresh hook without requiring a frontend framework.

**3. Example walkthrough.** Exercise the live/frozen journeys in Fieldnotes. Use the plain-HTML fixture to prove the tool works outside the example's framework. Keep the existing hosted site private.

**4. Package and document.** Separate browser/server exports, avoid Node-only imports on the Worker path, add installation and framework snippets, and measure bundle size. Set an initial browser budget of 20 KB gzip excluding source maps; measure it before claiming it is met.

## Acceptance criteria

- An existing server-rendered site integrates through one route prefix, a perspective-aware content loader, and one optional dock mount.
- Public pages do not load the dock or make preview requests.
- All preview paths use the same session for entry, query, route, and asset reads; invalid sessions never grant a public fallback inside a preview refresh.
- Live changes appear without duplicate reloads; pause, reconnect, page visibility, route changes, and watched-dependency replacement work.
- Frozen content stays unchanged after draft edits and unrelated publications.
- Browser network responses, DOM, logs, URLs after exchange, and storage contain no management or preview bearer token. Cookies remain HttpOnly.
- Keyboard and mobile interaction work; the component does not restyle the host page or obscure essential controls.
- The example runs on its existing Worker host; a plain Fetch-server fixture demonstrates framework independence.

## Explicitly deferred

Inline editing, click-to-edit overlays, drag/drop layout, publishing controls, AI suggestions, automatic draft selection, collaboration/comments, reusable sharing links, viewport simulation, a hosted iframe shell, and a new WebSocket service. Revisit only after the basic dock feels useful in the example application.

## Implemented reference — September 10, 2026

The first dock now lives in `src/preview-dock.ts`, integrated into the real Astro Fieldnotes app at `examples/fieldnotes`. It includes live version polling, frozen context checks, pause/resume, explicit refresh, expiry handling, HttpOnly session routes, and field inspection. The workshop demonstrates the rest of the CMS and links an honest feature ledger. Inline writes and an independently packaged distribution remain next steps. See `examples/fieldnotes/README.md` for local startup and integration.
