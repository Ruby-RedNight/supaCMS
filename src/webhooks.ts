import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { resolve4 } from 'node:dns/promises';
import { request } from 'node:https';
import ipaddr from 'ipaddr.js';
import type { Database } from './db.js';
import { ApiError } from './errors.js';

export const topics = [
  'entry.publish',
  'entry.unpublish',
  'release.publish',
  'release.unpublish',
  'release.schedule.failed',
  'release.expiration.failed',
  'asset.ready',
];

function keyBuffer(key: string) {
  const bytes = Buffer.from(key, 'base64');
  if (bytes.length !== 32) {
    throw new ApiError(
      503,
      'webhook_key_missing',
      'Configure a 32-byte base64 WEBHOOK_ENCRYPTION_KEY',
    );
  }
  return bytes;
}

export function seal(value: string, key: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBuffer(key), iv);
  return [iv, Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]), cipher.getAuthTag()]
    .map(b => b.toString('base64'))
    .join('.');
}

export function unseal(value: string, key: string) {
  const [iv, bytes, tag] = value.split('.').map(v => Buffer.from(v, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', keyBuffer(key), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(bytes), decipher.final()]).toString('utf8');
}

export function signature(body: string, secret: string, timestamp: number) {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export function verifySignature(body: string, secret: string, header: string, now = Date.now()) {
  const match = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(header);
  if (
    !match ||
    !Number.isSafeInteger(Number(match[1])) ||
    Math.abs(now / 1000 - Number(match[1])) > 300
  ) {
    return false;
  }
  const expected = Buffer.from(signature(body, secret, Number(match[1])));
  const actual = Buffer.from(header);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function destination(input: unknown, allowedHosts: string[]) {
  let url: URL;
  try {
    url = new URL(String(input));
  } catch {
    throw new ApiError(422, 'invalid_webhook_url', 'Use an HTTPS webhook URL');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== '443') ||
    !allowedHosts.includes(url.hostname)
  ) {
    throw new ApiError(
      422,
      'invalid_webhook_url',
      'Webhook host must be operator-allowlisted HTTPS on port 443',
    );
  }
  return url;
}

export function isPublicIPv4(address: string) {
  try {
    const ip = ipaddr.parse(address);
    return ip.kind() === 'ipv4' && ip.range() === 'unicast';
  } catch {
    return false;
  }
}

export type WebhookTransport = (
  url: URL,
  body: string,
  headers: Record<string, string>,
) => Promise<number>;

async function resolveWithTimeout(hostname: string, timeoutMs = 5000): Promise<string[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      resolve4(hostname),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('dns_timeout')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export const sendWebhook: WebhookTransport = async (url, body, headers) => {
  // Resolve once, reject non-public addresses, and pin the vetted address through
  // TLS connection setup. Redirects are never followed. IPv6 is not used here.
  const addresses = await resolveWithTimeout(url.hostname);
  if (!addresses.length || addresses.some(a => !isPublicIPv4(a))) {
    throw new Error('unsafe_destination');
  }
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'POST',
        headers,
        family: 4,
        lookup: (_hostname, options, cb: any) =>
          options?.all
            ? cb(null, [{ address: addresses[0], family: 4 }])
            : cb(null, addresses[0], 4),
      },
      response => {
        const code = response.statusCode ?? 0;
        response.destroy();
        resolve(code);
      },
    );
    const timeout = setTimeout(() => req.destroy(new Error('delivery_timeout')), 10000);
    req.on('close', () => clearTimeout(timeout));
    req.on('error', reject);
    req.end(body);
  });
};

export async function deliverOne(
  db: Database,
  key: string,
  allowedHosts: string[],
  send: WebhookTransport = sendWebhook,
) {
  const lease = randomUUID();
  const row = await db.transaction(async tx => {
    const candidate = (
      await tx.query(
        `SELECT d.id FROM cms.deliveries d JOIN cms.webhooks w ON w.id=d.webhook_id
      WHERE d.state='pending' AND w.enabled AND d.next_attempt_at<=now() AND (d.lease_until IS NULL OR d.lease_until<now())
      ORDER BY d.next_attempt_at,d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED`,
      )
    ).rows[0];
    if (!candidate) {
      return null;
    }
    return (
      await tx.query(
        `UPDATE cms.deliveries SET attempts=attempts+1,lease_token=$2,lease_until=now()+interval '30 seconds'
      WHERE id=$1 RETURNING *`,
        [candidate.id, lease],
      )
    ).rows[0];
  });
  if (!row) {
    return null;
  }

  let status: number | null = null;
  let error: string | null = null;
  try {
    const data = (
      await db.query(
        `SELECT e.id::text,e.type,e.resource,e.detail,e.occurred_at,w.url,w.secret_encrypted,w.enabled
      FROM cms.events e JOIN cms.webhooks w ON w.id=$2 WHERE e.id=$1`,
        [row.event_id, row.webhook_id],
      )
    ).rows[0];
    if (!data.enabled) {
      throw new Error('disabled');
    }
    const url = destination(data.url, allowedHosts);
    const body = JSON.stringify({
      id: data.id,
      type: data.type,
      resource: data.resource,
      detail: data.detail,
      occurred_at: data.occurred_at,
    });
    const signed = signature(
      body,
      unseal(data.secret_encrypted, key),
      Math.floor(Date.now() / 1000),
    );
    status = await send(url, body, {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(body)),
      'X-SupaCMS-Event': data.id,
      'X-SupaCMS-Signature': signed,
    });
    if (status < 200 || status >= 300) {
      error = `http_${status}`;
    }
  } catch {
    error = 'delivery_error';
  }

  const state = error ? (row.attempts >= 8 ? 'failed' : 'pending') : 'delivered';
  await db.query(
    `UPDATE cms.deliveries SET state=$3,last_status=$4,last_error=$5,lease_token=NULL,lease_until=NULL,
    next_attempt_at=now()+($6::integer * interval '1 second') WHERE id=$1 AND lease_token=$2`,
    [row.id, lease, state, status, error, Math.min(3600, 5 * 2 ** (row.attempts - 1))],
  );
  return { id: row.id, state, attempts: row.attempts };
}

export function startWebhooks(db: Database) {
  const key = process.env.WEBHOOK_ENCRYPTION_KEY;
  if (!key) {
    return { async stop() {} };
  }
  keyBuffer(key);
  const hosts = (process.env.WEBHOOK_ALLOWED_HOSTS ?? '')
    .split(',')
    .map(h => h.trim())
    .filter(Boolean);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = Promise.resolve();
  const tick = () => {
    running = (async () => {
      for (let i = 0; i < 25 && !stopped; i++) {
        if (!(await deliverOne(db, key, hosts))) {
          break;
        }
      }
    })()
      .catch(() => console.error('Webhook worker tick failed; retrying'))
      .finally(() => {
        if (!stopped) {
          timer = setTimeout(tick, 1000);
        }
      });
  };
  tick();
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
