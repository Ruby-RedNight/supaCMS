import { useSyncExternalStore } from 'react';
import type { SupaCMS } from '@supacms/client';
import {
  sharedSectionsModel,
  kinds,
  type LinkedSection,
  type Section,
  type PageRow,
} from './layout';
import { type Item, errorText } from './types';
import { fieldSource } from '@supacms/client/preview';

export type SharedItem = Item & { data: { title: string; section: Section } };
export function isSharedItem(item: Item): item is SharedItem {
  return (
    item.model === sharedSectionsModel.id &&
    typeof item.data?.title === 'string' &&
    kinds.includes((item.data?.section as Section)?.kind)
  );
}

type State = { item?: SharedItem; error?: string };
const caches = new WeakMap<SupaCMS, Map<string, ReturnType<typeof store>>>();
function store(client: SupaCMS, id: string) {
  let state: State = {};
  const listeners = new Set<() => void>();
  let pending: AbortController | undefined;
  let channel: BroadcastChannel | undefined;
  let timer: number | undefined;
  function poll() {
    if (!document.hidden && !pending) void load();
  }
  function update(next: State) {
    if (
      next.item &&
      state.item &&
      state.item.revision === next.item.revision &&
      state.item.status === next.item.status &&
      state.item.published_revision === next.item.published_revision
    )
      return;
    state = next;
    listeners.forEach(fn => fn());
  }
  async function load() {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    try {
      const result: Item = await client.raw('get', '/v1/entries/{id}', {
        path: { id },
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        if (!isSharedItem(result)) throw Error('Shared section unavailable.');
        update({ item: result });
      }
    } catch (e) {
      if (!controller.signal.aborted && !state.item) update({ error: errorText(e) });
    } finally {
      if (pending === controller) pending = undefined;
    }
  }
  const record = {
    get: () => state,
    set(item?: Item) {
      if (item && item.id === id && isSharedItem(item)) {
        pending?.abort();
        update({ item });
      } else void load();
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      if (listeners.size === 1) {
        caches.get(client)?.set(id, record);
        timer = window.setInterval(poll, 15000);
        document.addEventListener('visibilitychange', poll);
        void load();
        if (typeof BroadcastChannel !== 'undefined') {
          channel = new BroadcastChannel(topic(client));
          channel.onmessage = event => {
            if (event.data === id) void load();
          };
        }
      }
      return () => {
        listeners.delete(fn);
        if (!listeners.size) {
          pending?.abort();
          channel?.close();
          clearInterval(timer);
          document.removeEventListener('visibilitychange', poll);
          caches.get(client)?.delete(id);
        }
      };
    },
  };
  return record;
}
const topic = (client: SupaCMS) => 'supacms:shared:' + client.baseUrl.href;
// Never broadcast draft data across tabs. Each reader reloads using its own credentials.
export function refreshShared(client: SupaCMS, id: string, item?: Item) {
  caches.get(client)?.get(id)?.set(item);
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(topic(client));
    channel.postMessage(id);
    channel.close();
  }
}
export function useShared(client: SupaCMS, id: string) {
  let cache = caches.get(client);
  if (!cache) caches.set(client, (cache = new Map()));
  let record = cache.get(id);
  if (!record) cache.set(id, (record = store(client, id)));
  return useSyncExternalStore(record.subscribe, record.get);
}

export async function createShared(
  client: SupaCMS,
  title: string,
  section: Section,
  requestKey: string,
) {
  const result: Item = await client.raw('post', '/v1/entries', {
    body: { model: sharedSectionsModel.id, data: { title, section } },
    idempotencyKey: requestKey,
  });
  if (!isSharedItem(result)) throw Error('The new shared entry is not readable.');
  return result;
}
export function saveShared(client: SupaCMS, entry: Item, section: Section) {
  return patch(client, entry, 'section', section);
}
async function patch(client: SupaCMS, item: Item, field: string, value: unknown) {
  const result: Item = await client.raw('patch', '/v1/entries/{id}', {
    path: { id: item.id },
    body: {
      expected_revision: item.revision,
      operations: [{ op: 'set', path: fieldSource(item.id, field).field, value }],
    },
    idempotencyKey: crypto.randomUUID(),
  });
  if (item.model === sharedSectionsModel.id) refreshShared(client, item.id, result);
  return result;
}
export async function linkSource(
  client: SupaCMS,
  source: Item,
  name: string,
  linked: LinkedSection,
) {
  const rows = source.data[name] as PageRow[];
  if (!rows.some(row => row._key === linked._key)) throw Error('The original section is missing.');
  return patch(
    client,
    source,
    name,
    rows.map(row => (row._key === linked._key ? linked : row)),
  );
}
