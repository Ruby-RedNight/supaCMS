# Live editing transport

The Node API server and disposable Studio demo host one in-memory Yjs room per entry. Configure `CORS_ALLOWED_ORIGINS` with the exact Studio origin if it differs from the API host. The demo additionally requires its exact loopback host and origin. Outside loopback, serve Studio over HTTPS and proxy WebSocket upgrades over WSS. All participants in an entry must reach the same server process. The Supabase Edge Function does not host this transport.

A participant can see unsaved edits as soon as they reach the room. Only an authenticated management identity with full read and write access to the active entry may join. Model and ownership grants still apply. The server rechecks access every 15 seconds. It authenticates the participant again for save announcements. Draft persistence always uses the management API with revision checks and the caller's own authority. No WebSocket frame publishes content or writes a revision.

## Protocol

1. Connect to `/v1/entries/{id}/collaborate`. Within ten seconds send a text frame containing a JSON object with `token` (the raw management bearer token or mapped Supabase JWT), `revision` (the current integer draft revision) and `seed` (base64 of `Y.encodeStateAsUpdate(doc)`). Omit the token only for the loopback demo. Keep credentials out of URLs, diagnostics and persistent browser storage.
2. The first authorized participant supplies the seed. Further joins receive the current room state. The server first sends a JSON text frame with `room` (a UUID), then a binary frame with byte 0 followed by a Yjs v1 snapshot. Apply the snapshot to an empty document. During reconnect, send the previous `room` UUID in the handshake to reject an unrelated replacement. Reconcile any offline updates only after the room matches.
3. Send Yjs v1 document updates prefixed by byte 1. Other peers receive the same binary frame. Suppress retransmission of remote updates. Byte 2 prefixes a y-protocols awareness update containing one local client. Each connection owns one cursor ID. The server stamps the authenticated actor name, replays current awareness to late joiners and sends removals on disconnect.
4. After a successful HTTP draft save, send a text frame containing `{"saved":2}` with the actual new revision. The server checks the current stored revision before notifying other participants. Use the saved revision as the new comparison base. Keep newer edits pending. A revision change outside the room without a matching confirmation causes the server to close stale sessions after a heartbeat grace period.
5. Close normally with code 1000 to leave. When the final participant closes normally the server discards the room. If the last participant disconnects with 1001 or 1006, the server holds the room for 20 seconds to allow reconnection. A server restart discards all rooms. Leaving a shared room does not undo edits already sent to other participants.

## Failure handling

- Code 4409 indicates a stale draft revision or a replaced room. Preserve pending edits, fetch the current draft and review conflicts before starting a fresh room. Never replay a previous room's updates into a new room automatically.
- Codes 4401 and 4403 indicate an authentication timeout or unavailable entry access. Sign in again or check permissions. Code 4400 indicates a malformed frame.
- The process accepts up to 128 rooms and 512 sockets, with at most 40 participants per room. Client messages have a 2 MiB limit, awareness payloads have a 16 KiB limit and the room accepts 8 MiB of cumulative seed and updates. Code 1009 indicates a size limit. Code 1013 indicates capacity or backpressure. Save before starting a new session.
- Field-level presence and comments use separate HTTP endpoints with a three-second refresh and 15-second presence expiry. They continue to work on servers without WebSocket support. They share field names and identity, without transmitting draft values.
