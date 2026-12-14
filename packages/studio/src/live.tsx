import { createContext, useContext, useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import { toBase64 } from 'lib0/buffer';
import type { SupaCMS } from '@supacms/client';
import type { Edits } from './autosave';
import { type Item, type Model, text } from './types';
import { changes, seedDocument, putField, preserveCaret } from './live-document';

type Live = { doc: Y.Doc; awareness: Awareness; ready: boolean };
const context = createContext<Live | null>(null);
export const LiveProvider = context.Provider;
export const useLiveDoc = () => useContext(context);
type Options = {
  client: SupaCMS;
  token?: string;
  item: Item;
  model: Model;
  enabled: boolean;
  autosave: boolean;
  actor: string;
  pending: () => Edits;
  apply: (edits: Edits, saved?: Item) => void;
};
type Status = 'Connecting' | 'Live' | 'Reconnecting' | 'Local editing' | 'Disconnected';
const colors = ['#09745f', '#a34406', '#3454c7', '#863c98', '#bd315d'];
export function useLiveEntry(options: Options) {
  const { client, token, enabled, item, model, actor } = options;
  const latest = useRef(options);
  latest.current = options;
  const [live, setLive] = useState<Live | null>(null);
  const [status, setStatus] = useState<Status>('Connecting');
  const [peers, count] = useState(0);
  const [leader, elect] = useState(true);
  useEffect(() => {
    if (live) live.awareness.setLocalStateField('autosave', options.autosave);
  }, [live, options.autosave]);
  const [epoch, rejoin] = useState(0);
  const controller = useRef<{
    saved: (saved: Item) => void;
    change: (k: string, value: string) => void;
    revision: number;
  } | null>(null);
  useEffect(() => {
    if (!enabled || !item.id) return;
    const fields = model.schema.properties ?? {};
    const url = new URL(client.baseUrl.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname =
      url.pathname.replace(/\/$/, '') +
      '/v1/entries/' +
      encodeURIComponent(item.id) +
      '/collaborate';
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    awareness.setLocalState({ user: { name: actor, color: colors[doc.clientID % colors.length] } });
    let base = item;
    let socket: WebSocket | undefined,
      room: string | undefined,
      retry = 0,
      timer = 0;
    let active = true,
      connected = false,
      joined = false;
    const remote = Symbol();
    const abort = new AbortController();
    const seed = seedDocument(fields, item.data);
    const encoded = toBase64(Y.encodeStateAsUpdate(seed));
    seed.destroy();
    function binary(type: number, update: Uint8Array) {
      if (!connected || socket?.readyState !== WebSocket.OPEN) return;
      const frame = new Uint8Array(update.length + 1);
      frame[0] = type;
      frame.set(update, 1);
      socket.send(frame);
    }
    function render(saved?: Item, fromPeer = false) {
      if (!active || !joined) return;
      const next = changes(doc, fields, base.data);
      if (fromPeer) {
        for (const key of Object.keys(fields)) {
          const before = latest.current.pending()[key] ?? text(base.data[key]);
          const after = next[key] ?? text(base.data[key]);
          if (before !== after) preserveCaret(key, after);
        }
      }
      latest.current.apply(next, saved);
    }
    function awarenessChanged(_change: unknown, origin: unknown) {
      if (!active) return;
      if (origin !== remote) binary(2, encodeAwarenessUpdate(awareness, [doc.clientID]));
      const editors = awareness.getStates();
      count(Math.max(0, editors.size - 1));
      // Only one opted-in editor should PATCH a shared draft after an idle period.
      elect(
        !Array.from(editors).some(([id, state]) => id < doc.clientID && state.autosave === true),
      );
    }
    awareness.on('update', awarenessChanged);
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (!joined || !active) return;
      if (origin !== remote) binary(1, update);
      render(undefined, origin === remote);
    });
    function saved(result: Item, notify: boolean) {
      if (!active || !joined || result.revision <= base.revision) return;
      base = result;
      if (notify && connected && socket?.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify({ saved: result.revision }));
      render(result);
    }
    async function receiveSave(revision: number) {
      if (revision <= base.revision) return;
      try {
        const next: Item = await client.raw('get', '/v1/entries/{id}', {
          path: { id: item.id },
          signal: abort.signal,
        });
        if (next.revision === revision) saved(next, false);
      } catch {
        if (active) socket?.close(4001);
      }
    }
    function snapshot(bytes: Uint8Array) {
      const first = !joined;
      const pending = latest.current.pending();
      Y.applyUpdate(doc, bytes, remote);
      // Never silently replace overlapping work produced while the socket opened.
      const incoming = first ? changes(doc, fields, base.data) : {};
      if (
        first &&
        Object.keys(pending).some(k => Object.hasOwn(incoming, k) && pending[k] !== incoming[k])
      ) {
        socket?.close(1000);
        setStatus('Local editing');
        return;
      }
      connected = joined = true;
      retry = 0;
      if (first) {
        controller.current = {
          get revision() {
            return base.revision;
          },
          saved: result => saved(result, true),
          change: (key, value) => putField(doc, key, fields[key], value),
        };
        doc.transact(() => {
          for (const [k, value] of Object.entries(pending)) putField(doc, k, fields[k], value);
        });
        setLive({ doc, awareness, ready: true });
      } else {
        // Same room only. Merge any local operations accumulated during a network outage.
        binary(1, Y.encodeStateAsUpdate(doc, Y.encodeStateVectorFromUpdate(bytes)));
      }
      render();
      awareness.setLocalState(awareness.getLocalState());
      setStatus('Live');
    }
    function connect() {
      if (!active) return;
      setStatus(joined ? 'Reconnecting' : 'Connecting');
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        setStatus('Local editing');
        return;
      }
      socket = ws;
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        if (active)
          ws.send(
            JSON.stringify({
              token,
              revision: base.revision,
              room,
              seed: room ? undefined : encoded,
            }),
          );
      };
      ws.onmessage = event => {
        if (!active || ws !== socket) return;
        try {
          if (typeof event.data === 'string') {
            const info = JSON.parse(event.data);
            if (info.room) room = info.room;
            if (info.saved) void receiveSave(info.saved);
            return;
          }
          const data = new Uint8Array(event.data);
          if (data[0] === 0) snapshot(data.subarray(1));
          else if (data[0] === 1) Y.applyUpdate(doc, data.subarray(1), remote);
          else if (data[0] === 2) applyAwarenessUpdate(awareness, data.subarray(1), remote);
        } catch {
          ws.close(4400);
        }
      };
      ws.onclose = event => {
        if (!active) return;
        connected = false;
        removeAwarenessStates(
          awareness,
          [...awareness.getStates().keys()].filter(id => id !== doc.clientID),
          remote,
        );
        if (joined && event.code !== 1000 && event.code < 4400 && retry < 5) {
          setStatus('Reconnecting');
          timer = window.setTimeout(connect, 500 * 2 ** retry++);
        } else setStatus(joined ? 'Disconnected' : 'Local editing');
      };
    }
    connect();
    return () => {
      active = false;
      clearTimeout(timer);
      abort.abort();
      controller.current = null;
      socket?.close(1000);
      awareness.destroy();
      doc.destroy();
      setLive(null);
      count(0);
      elect(true);
    };
  }, [enabled, client, token, actor, item.id, model.version, epoch]);
  useEffect(() => {
    if (controller.current && item.revision !== controller.current.revision) rejoin(i => i + 1);
  }, [item.revision]);
  return {
    live,
    status: enabled && item.id ? status : null,
    peers,
    leader: !live || (status === 'Live' && leader),
    change(key: string, value: string) {
      if (!controller.current) return false;
      controller.current.change(key, value);
      return true;
    },
    saved(result: Item) {
      if (!controller.current) return false;
      controller.current.saved(result);
      return true;
    },
  };
}
