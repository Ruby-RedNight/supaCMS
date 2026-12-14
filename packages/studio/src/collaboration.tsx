import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Users } from 'lucide-react';
import type { Access } from './releases';
import { label, type Item } from './types';

type Pulse = {
  viewers: { actor: string; field: string | null }[];
  threads: { field: string; open: number }[];
  version: string;
};
type Session = Access & { item: Item };
const context = createContext<(Session & { pulse: Pulse; refresh: () => void }) | null>(null);
export const useSession = () => useContext(context);
const empty: Pulse = { viewers: [], threads: [], version: '' };

export function Collaboration({
  children,
  focus,
  ...access
}: Session & { focus: string; children: ReactNode }) {
  const { client, item, actor, can } = access;
  const [pulse, setPulse] = useState(empty);
  const field = useRef(focus);
  field.current = focus;
  const request = useRef(() => {});
  const allowed =
    !!item.id && (can('admin') || (!actor.policy?.read_fields && can('content:read')));
  useEffect(() => {
    if (!allowed) return;
    // The server tracks this tab independently of other tabs using the same identity.
    const session = crypto.randomUUID();
    const send = (body: object, signal?: AbortSignal) =>
      client.raw('put', '/v1/entries/{id}/presence', {
        path: { id: item.id },
        body: { session, ...body },
        signal,
      });
    let active = true;
    let timer = 0;
    let inFlight = false;
    let pending = false;
    const ac = new AbortController();
    async function renew() {
      if (!active) return;
      clearTimeout(timer);
      if (inFlight) {
        pending = true;
        return;
      }
      inFlight = true;
      const hidden = document.visibilityState === 'hidden';
      let delay = 3000;
      try {
        const next: Pulse = await send(
          hidden ? { leave: true } : field.current ? { field: field.current } : {},
          ac.signal,
        );
        if (active && !hidden)
          setPulse(old => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
      } catch (e) {
        if (active) {
          setPulse(empty);
          if (
            e &&
            typeof e === 'object' &&
            'status' in e &&
            [403, 404, 405].includes(Number(e.status))
          )
            active = false;
          delay = 15000;
        }
      } finally {
        inFlight = false;
        if (active && (pending || !hidden)) timer = window.setTimeout(renew, pending ? 100 : delay);
        pending = false;
      }
    }
    request.current = () => void renew();
    void renew();
    document.addEventListener('visibilitychange', renew);
    return () => {
      active = false;
      ac.abort();
      clearTimeout(timer);
      request.current = () => {};
      document.removeEventListener('visibilitychange', renew);
      // A lost disconnect is handled by the short server lease.
      void send({ leave: true }).catch(() => {});
    };
  }, [client, item.id, allowed]);
  const previous = useRef(focus);
  useEffect(() => {
    if (previous.current === focus) return;
    previous.current = focus;
    const timer = window.setTimeout(() => request.current(), 300);
    return () => clearTimeout(timer);
  }, [focus]);
  return (
    <context.Provider
      value={allowed ? { ...access, pulse, refresh: () => request.current() } : null}
    >
      {children}
    </context.Provider>
  );
}

export function Presence() {
  const session = useSession();
  if (!session?.pulse.viewers.length) return null;
  return (
    <div className="entryPresence" role="status">
      <Users size={16} />
      <span>
        {session.pulse.viewers
          .map(
            ({ actor, field }) =>
              (actor === session.actor.id ? 'Another tab' : actor) +
              (field ? ' on ' + label(field) : ' viewing'),
          )
          .join(' · ')}
      </span>
    </div>
  );
}
