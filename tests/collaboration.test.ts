import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { collaborationRooms } from '../src/collaboration.js';
import { connect, migrate, type Database } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import { createApp } from '../src/app.js';

let db: Database, token: string, app: ReturnType<typeof createApp>;
async function write(path: string, body: unknown, method = 'POST') {
  const res = await app.request('/v1/' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 200, await res.text());
}
before(async () => {
  db = await connect();
  await migrate(db);
  token = await issueToken(db, 'studio', ['admin']);
  app = createApp(db);
  await write('models', {
    id: 'article',
    schema: { type: 'object', properties: { title: { type: 'string' } } },
  });
  for (const id of ['live', 'auth', 'save'])
    await write('entries', { model: 'article', id, data: { title: 'Hello' } });
});
after(async () => db.close());

// Exercise the room protocol without opening a listening socket in the unit suite.
class Channel extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  frames: (Buffer | string)[] = [];
  send(data: Buffer | string) {
    this.frames.push(data);
    this.emit('response');
  }
  close(code = 1000) {
    this.readyState = 3;
    this.emit('close', code);
  }
  json(data: unknown) {
    this.emit('message', Buffer.from(JSON.stringify(data)), false);
  }
  frame(tag: number, data: Uint8Array) {
    this.emit('message', Buffer.concat([Buffer.from([tag]), data]), true);
  }
}
function open(connect: ReturnType<typeof collaborationRooms>, entry = 'live') {
  const socket = new Channel();
  connect(socket as unknown as WebSocket, entry);
  return socket;
}
async function handshake(socket: Channel, title: string, options: object = {}) {
  const doc = new Y.Doc();
  doc.getText('title').insert(0, title);
  const seed = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
  doc.destroy();
  const response = once(socket, 'response');
  socket.json({ revision: 1, token, seed, ...options });
  await response;
  const { room } = JSON.parse(socket.frames.shift() as string);
  const snapshot = socket.frames.shift() as Buffer;
  assert.equal(snapshot[0], 0);
  const result = new Y.Doc();
  Y.applyUpdate(result, snapshot.subarray(1));
  return { doc: result, room };
}
async function denied(socket: Channel, options: object, code: number) {
  const closed = once(socket, 'close');
  socket.json({ revision: 1, token, ...options });
  assert.equal((await closed)[0], code);
  assert.equal(socket.frames.length, 0);
}
function awareness() {
  const encoder = encoding.createEncoder();
  for (const n of [1, 52, 7]) encoding.writeVarUint(encoder, n);
  encoding.writeVarString(
    encoder,
    JSON.stringify({ user: { name: 'pretend', color: '#123456' }, field: 'title' }),
  );
  return encoding.toUint8Array(encoder);
}
function readCursor(socket: Channel) {
  const data = socket.frames.shift() as Buffer;
  assert.equal(data[0], 2);
  const decoder = decoding.createDecoder(data.subarray(1));
  assert.equal(decoding.readVarUint(decoder), 1);
  assert.equal(decoding.readVarUint(decoder), 52);
  decoding.readVarUint(decoder);
  return JSON.parse(decoding.readVarString(decoder));
}

test('late joins, cursor attribution, update relay, reconnect and clean discard', async () => {
  const connect = collaborationRooms(db);
  const first = open(connect),
    second = open(connect);
  const a = await handshake(first, 'Hello');
  a.doc.getText('title').insert(5, '!');
  first.frame(1, Y.encodeStateAsUpdate(a.doc));
  first.frame(2, awareness());
  const b = await handshake(second, 'Ignored');
  assert.equal(a.room, b.room);
  assert.equal(b.doc.getText('title').toString(), 'Hello!');
  assert.equal(readCursor(second).user.name, 'studio');
  b.doc.getText('title').insert(0, 'New ');
  second.frame(1, Y.encodeStateAsUpdate(b.doc));
  const update = first.frames.shift() as Buffer;
  assert.equal(update[0], 1);
  Y.applyUpdate(a.doc, update.subarray(1));
  assert.equal(a.doc.getText('title').toString(), 'New Hello!');
  first.close();
  assert.equal(readCursor(second), null);
  second.close(1006);
  const again = open(connect);
  const c = await handshake(again, 'Ignored', { room: a.room });
  assert.equal(c.doc.getText('title').toString(), 'New Hello!');
  again.close();
  await denied(open(connect), { room: a.room }, 4409);
  const fresh = open(connect);
  const d = await handshake(fresh, 'Hello');
  assert.notEqual(d.room, a.room);
  fresh.close();
  const entry = (await db.query("SELECT draft_revision FROM cms.entries WHERE id='live'")).rows[0];
  assert.equal(entry.draft_revision, 1);
  for (const v of [a, b, c, d]) v.doc.destroy();
});

test('rooms enforce current draft, model, ownership, full read and write grants', async () => {
  const connect = collaborationRooms(db);
  const restricted = await issueToken(db, 'restricted', ['content:read', 'content:write']);
  for (const credential of [
    'invalid',
    await issueToken(db, 'reader', ['content:read']),
    await issueToken(db, 'wrong-model', ['content:read', 'content:write'], ['secret']),
  ]) {
    await denied(open(connect, 'auth'), { token: credential }, 4403);
  }
  for (const policy of [
    { own_only: true },
    { read_fields: ['title'] },
    { write_fields: ['title'] },
  ]) {
    await write('credentials/restricted/policy', { policy }, 'PUT');
    await denied(open(connect, 'auth'), { token: restricted }, 4403);
  }
  await denied(open(connect, 'auth'), { revision: 2 }, 4409);
  await denied(open(connect, 'missing'), {}, 4403);
  await denied(open(connect, 'auth'), { seed: 'not-a-document' }, 4400);
});
test('only confirmed saved revisions advance shared rooms', async () => {
  const connect = collaborationRooms(db);
  const first = open(connect, 'save'),
    other = open(connect, 'save');
  const a = await handshake(first, 'Hello');
  await handshake(other, 'Hello');
  const bad = open(connect, 'save');
  await handshake(bad, 'Hello');
  await denied(bad, { saved: 2 }, 4409);
  await write('entries/save', { expected_revision: 1, data: { title: 'Updated' } }, 'PUT');
  const ack = once(other, 'response');
  first.json({ saved: 2 });
  await ack;
  assert.equal(other.frames.shift(), JSON.stringify({ saved: 2 }));
  const next = open(connect, 'save');
  assert.equal((await handshake(next, 'Updated', { revision: 2 })).room, a.room);
  first.close();
  other.close();
  next.close();
});
