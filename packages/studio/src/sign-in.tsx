import { useState, useEffect, useRef } from 'react';
import { createClient } from '@supabase/supabase-js';
import { SupaCMS } from '@supacms/client';
import type { Actor, Model } from './types';
import { Landscape } from './landscape';
import { Layers, ArrowRight } from 'lucide-react';
import './sign-in.css';

export type AuthConfig = { url: string; key: string; endpoint: string };
export type EditorSession = {
  token: string;
  client: SupaCMS;
  actor: Actor;
  models: Model[];
  demo: false;
  email: string;
  logout: () => void;
};

export function SignIn({
  config,
  children,
}: {
  config: AuthConfig;
  children: (session: EditorSession) => React.ReactNode;
}) {
  const [auth] = useState(
    () =>
      createClient(config.url, config.key, {
        auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: true },
      }).auth,
  );
  const [editor, setEditor] = useState<EditorSession>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const jwt = useRef('');
  const attempt = useRef(0);

  function clear() {
    attempt.current++;
    jwt.current = '';
    setEditor(undefined);
    history.replaceState(null, '', location.pathname);
  }

  async function logout(message = '') {
    clear();
    setBusy(true);
    setError(message);
    try {
      const { error } = await auth.signOut({ scope: 'local' });
      if (error) throw error;
    } catch {
      setError(
        'Studio closed your workspace. Reload this tab to clear the session before signing in again.',
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const {
      data: { subscription },
    } = auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' && jwt.current) {
        clear();
        setBusy(false);
        setError('Your session ended. Sign in again to continue.');
      }
      if (session && event === 'TOKEN_REFRESHED' && jwt.current) {
        jwt.current = session.access_token;
        setEditor(old => old && { ...old, token: session.access_token });
      }
    });
    return () => {
      subscription.unsubscribe();
      auth.stopAutoRefresh();
    };
  }, [auth]);

  async function login(data: FormData) {
    const current = ++attempt.current;
    setBusy(true);
    setError('');
    try {
      const {
        data: { session },
        error,
      } = await auth.signInWithPassword({
        email: String(data.get('email')).trim(),
        password: String(data.get('password')),
      });
      if (current !== attempt.current) return;
      if (error || !session) {
        setError(
          error?.code === 'invalid_credentials'
            ? 'Check your email and password and try again.'
            : error?.code === 'email_not_confirmed'
              ? 'Confirm your email address before signing in.'
              : 'Could not sign in. Check your connection or try again later.',
        );
        return;
      }
      jwt.current = session.access_token;
      // Keep a stable SDK across token rotation so mounted drafts and undo history survive.
      // The SDK intentionally omits Authorization for anonymous delivery calls.
      const client = new SupaCMS(config.endpoint, session.access_token, async (input, init) => {
        const headers = new Headers(init?.headers);
        const personal = headers.get('Authorization') === 'Bearer ' + session.access_token;
        if (personal) {
          if (current !== attempt.current || !jwt.current) throw new Error('Session ended');
          headers.set('Authorization', 'Bearer ' + jwt.current);
        }
        const response = await fetch(input, { ...init, headers });
        if (
          response.status === 401 &&
          personal &&
          current === attempt.current &&
          headers.get('Authorization') === 'Bearer ' + jwt.current
        ) {
          void logout(
            'This account needs an active CMS grant. Ask your administrator to check your Studio access.',
          );
        }
        return response;
      });
      const actor: Actor = await client.raw('get', '/v1/me');
      const models: Model[] = (await client.raw('get', '/v1/models')).items;
      if (current === attempt.current)
        setEditor({
          client,
          actor,
          models,
          demo: false,
          token: jwt.current,
          email: session.user.email || actor.id,
          logout: () => void logout(),
        });
    } catch (e) {
      if (current !== attempt.current) return;
      const denied =
        e && typeof e === 'object' && 'status' in e && [401, 403].includes(Number(e.status));
      await logout(
        denied
          ? 'Your account needs permission to read this workspace. Contact your administrator.'
          : 'Could not open this workspace. Check the CMS connection and try again.',
      );
    } finally {
      if (current === attempt.current) setBusy(false);
    }
  }

  if (editor) return children(editor);
  return (
    <main className="studioSignIn">
      <section>
        <strong className="brand">
          <Layers /> supaCMS <span>Studio</span>
        </strong>
        <form
          onSubmit={e => {
            e.preventDefault();
            if (busy) return;
            const form = e.currentTarget;
            const data = new FormData(form);
            (form.elements.namedItem('password') as HTMLInputElement).value = '';
            void login(data);
          }}
        >
          <h1>Sign in to Studio</h1>
          <p>Use the email and password for your workspace.</p>
          <label>
            Email address
            <input autoComplete="email" name="email" type="email" required disabled={busy} />
          </label>
          <label>
            Password
            <input
              autoComplete="current-password"
              name="password"
              type="password"
              required
              disabled={busy}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            {busy ? 'Opening Studio…' : 'Sign in'}
            <ArrowRight />
          </button>
        </form>
        <small>{new URL(config.url).hostname}</small>
      </section>
      <figure>
        <Landscape cover="Alpine lake" />
        <figcaption>
          The editorial layer
          <br />
          for Supabase.
        </figcaption>
      </figure>
    </main>
  );
}
