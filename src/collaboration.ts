// Node transport only. Rooms never write CMS content or replace the revision checks
// on the management API. Tokens are sent in the first frame, never in a URL.
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { ServerType } from '@hono/node-server';
import { WebSocket, WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import type { Database } from './db.js';
import { authenticate, permit, resolveJwtSubject } from './auth.js';
import { authorizeResource } from './access.js';

const maxFrame = 2 * 1024 * 1024;
const maxRoom = 8 * 1024 * 1024;
type Cursor = { id: number; clock: number; state: Record<string, unknown> | null };
type Peer = { socket: WebSocket; cursor?: Cursor };
type Room = {
  id: string;
  revision: number;
  peers: Set<Peer>;
  doc: Y.Doc;
  received: number;
  expiry?: NodeJS.Timeout;
};
type Options = { origins: string[]; demo?: { origin: string; token: string } };
type Frame = Buffer | string;

async function authorize(db: Database, entry: string, token: string) {
  const header = 'Bearer ' + token;
  const subject = await resolveJwtSubject(header);
  const execute = db.readTransaction?.bind(db) ?? db.transaction.bind(db);
  return execute(async tx => {
    const actor = await authenticate(tx, header, undefined, subject);
    permit(actor, 'content:read');
    permit(actor, 'content:write');
    if (
      !actor.scopes.includes('admin') &&
      (actor.policy?.read_fields || actor.policy?.write_fields)
    )
      throw new Error('Full access required');
    await authorizeResource(tx, actor, '/v1/entries/:id', entry, {});
    const row = (
      await tx.query('SELECT draft_revision FROM cms.entries WHERE id=$1 AND archived_at IS NULL', [
        entry,
      ])
    ).rows[0];
    if (!row) throw new Error('Entry unavailable');
    return { actor: actor.id, revision: row.draft_revision as number };
  });
}
function binary(tag: number, data: Uint8Array) {
  return Buffer.concat([Buffer.from([tag]), data]);
}
function send(peer: Peer, frame: Frame) {
  if (peer.socket.readyState !== WebSocket.OPEN) return;
  if (peer.socket.bufferedAmount > maxRoom) peer.socket.close(1013, 'Slow connection');
  else peer.socket.send(frame);
}
function broadcast(room: Room, source: Peer, frame: Frame) {
  for (const peer of room.peers) if (peer !== source) send(peer, frame);
}

// y-protocols awareness wire format. Each socket may only publish one cursor.
// Re-encode it to bind attribution to the authenticated management identity.
function cursorFrame(cursor: Cursor) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarUint(encoder, cursor.id);
  encoding.writeVarUint(encoder, cursor.clock);
  encoding.writeVarString(encoder, JSON.stringify(cursor.state));
  return binary(2, encoding.toUint8Array(encoder));
}
function awareness(data: Uint8Array, peer: Peer, room: Room, actor: string) {
  if (data.length > 16384) throw new Error();
  const decoder = decoding.createDecoder(data);
  if (decoding.readVarUint(decoder) !== 1) throw new Error();
  const id = decoding.readVarUint(decoder),
    clock = decoding.readVarUint(decoder);
  const state = JSON.parse(decoding.readVarString(decoder));
  if (decoding.hasContent(decoder) || !Number.isSafeInteger(clock) || !Number.isSafeInteger(id))
    throw new Error();
  if (peer.cursor ? peer.cursor.id !== id : [...room.peers].some(other => other.cursor?.id === id))
    throw new Error();
  if (peer.cursor && clock < peer.cursor.clock) return;
  if (state !== null) {
    if (typeof state !== 'object' || Array.isArray(state)) throw new Error();
    const color = state.user?.color;
    state.user = {
      name: actor,
      color: typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : '#09745f',
    };
  }
  peer.cursor = { id, clock, state };
  broadcast(room, peer, cursorFrame(peer.cursor));
}

export function collaborationRooms(db: Database) {
  const rooms = new Map<string, Room>();
  function connect(socket: WebSocket, entry: string, demoToken?: string) {
    const peer: Peer = { socket };
    let room: Room | undefined,
      actor = '',
      token = '',
      joining = false,
      alive = true,
      checking = false,
      confirming = false;
    let frames = 0,
      windowStart = Date.now(),
      mismatchSince = 0;
    const timeout = setTimeout(() => socket.close(4401, 'Authentication required'), 10000);
    timeout.unref();
    function stale() {
      socket.close(4409, 'Draft revision changed');
    }
    function forbidden() {
      socket.close(4403, 'Entry access denied');
    }
    function invalid() {
      socket.close(4400, 'Invalid collaboration frame');
    }
    async function join(data: Buffer) {
      joining = true;
      const hello = JSON.parse(data.toString());
      token = demoToken ?? hello?.token;
      if (typeof token !== 'string' || !token || token.length > 16384) return forbidden();
      const grant = await authorize(db, entry, token).catch(() => null);
      if (socket.readyState !== WebSocket.OPEN) return;
      if (!grant) return forbidden();
      let existing = rooms.get(entry);
      // A room held for reconnection cannot supersede a newer draft.
      if (existing && !existing.peers.size && existing.revision !== grant.revision) {
        clearTimeout(existing.expiry);
        existing.doc.destroy();
        rooms.delete(entry);
        existing = undefined;
      }
      if (
        grant.revision !== hello.revision ||
        (existing && existing.revision !== grant.revision) ||
        (hello.room !== undefined && hello.room !== existing?.id)
      )
        return stale();
      if (existing && existing.peers.size >= 40) return socket.close(1013, 'Room full');
      if (!existing && rooms.size >= 128) return socket.close(1013, 'Too many rooms');
      actor = grant.actor;
      if (!existing) {
        if (typeof hello.seed !== 'string') return invalid();
        const seed = Buffer.from(hello.seed, 'base64');
        const doc = new Y.Doc();
        try {
          Y.applyUpdate(doc, seed);
        } catch {
          doc.destroy();
          return invalid();
        }
        room = {
          id: randomUUID(),
          revision: grant.revision,
          peers: new Set(),
          doc,
          received: seed.length,
        };
        rooms.set(entry, room);
      } else room = existing;
      clearTimeout(timeout);
      clearTimeout(room.expiry);
      room.peers.add(peer);
      send(peer, JSON.stringify({ room: room.id }));
      send(peer, binary(0, Y.encodeStateAsUpdate(room.doc)));
      for (const other of room.peers)
        if (other.cursor?.state) send(peer, cursorFrame(other.cursor));
    }
    async function confirm(saved: number) {
      if (!room || !Number.isSafeInteger(saved) || saved < 1) return invalid();
      if (saved <= room.revision) return;
      if (confirming) return invalid();
      confirming = true;
      const grant = await authorize(db, entry, token).catch(() => null);
      confirming = false;
      if (!grant || grant.actor !== actor) return forbidden();
      if (grant.revision !== saved) return stale();
      if (saved <= room.revision) return;
      room.revision = saved;
      mismatchSince = 0;
      broadcast(room, peer, JSON.stringify({ saved }));
    }
    socket.on('message', (raw, isBinary) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (!Buffer.isBuffer(raw)) return invalid();
      if (Date.now() - windowStart >= 1000) {
        windowStart = Date.now();
        frames = 0;
      }
      if (++frames > 200) return socket.close(1008, 'Too many frames');
      try {
        if (!room) {
          if (isBinary || joining) return invalid();
          void join(raw).catch(invalid);
          return;
        }
        if (!isBinary) {
          if (raw.length > 256) return invalid();
          void confirm(JSON.parse(raw.toString()).saved).catch(invalid);
          return;
        }
        if (raw[0] === 1) {
          if (room.received + raw.length > maxRoom) return socket.close(1009, 'Room size limit');
          Y.applyUpdate(room.doc, raw.subarray(1));
          room.received += raw.length;
          broadcast(room, peer, raw);
        } else if (raw[0] === 2) awareness(raw.subarray(1), peer, room, actor);
        else invalid();
      } catch {
        invalid();
      }
    });
    socket.on('error', () => socket.terminate());
    socket.on('pong', () => {
      alive = true;
    });
    const heartbeat = setInterval(async () => {
      if (!alive) return socket.terminate();
      if (!room || checking || socket.readyState !== WebSocket.OPEN) return;
      alive = false;
      socket.ping();
      checking = true;
      const grant = await authorize(db, entry, token).catch(() => null);
      checking = false;
      if (!grant || grant.actor !== actor) return forbidden();
      // A normal draft save is followed by a confirmation frame. Allow that
      // round-trip before treating a new revision as an external replacement.
      if (grant.revision === room.revision) mismatchSince = 0;
      else if (!mismatchSince) mismatchSince = Date.now();
      else if (Date.now() - mismatchSince >= 10000) stale();
    }, 15000);
    heartbeat.unref();
    socket.once('close', code => {
      clearTimeout(timeout);
      clearInterval(heartbeat);
      if (!room) return;
      room.peers.delete(peer);
      if (!room.peers.size) {
        const last = room;
        const discard = () => {
          rooms.delete(entry);
          last.doc.destroy();
        };
        if (code === 1006 || code === 1001) last.expiry = setTimeout(discard, 20000).unref();
        else discard();
      } else if (peer.cursor?.state) {
        broadcast(
          room,
          peer,
          cursorFrame({ id: peer.cursor.id, clock: peer.cursor.clock, state: null }),
        );
      }
    });
  }
  return connect;
}

export function attachCollaboration(server: ServerType, db: Database, options: Options) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxFrame,
    perMessageDeflate: false,
  });
  const connect = collaborationRooms(db);
  function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const entry = /^\/v1\/entries\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,79})\/collaborate$/.exec(
      request.url ?? '',
    )?.[1];
    const { origin, host } = request.headers;
    const allowed =
      origin &&
      host &&
      (options.demo
        ? origin === options.demo.origin && host === new URL(options.demo.origin).host
        : options.origins.includes(origin) ||
          origin === 'http://' + host ||
          origin === 'https://' + host);
    if (!entry || !allowed || wss.clients.size >= 512) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, ws => connect(ws, entry, options.demo?.token));
  }
  server.on('upgrade', upgrade);
  return () => {
    server.off('upgrade', upgrade);
    for (const ws of wss.clients) ws.terminate();
    wss.close();
  };
}
