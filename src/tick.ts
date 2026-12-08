import { createHash, timingSafeEqual } from 'node:crypto';
import type { Database } from './db.js';
import { processExpiration } from './expiration.js';
import { processDueRelease } from './scheduling.js';
import { deliverOne, sendWebhook, type WebhookTransport } from './webhooks.js';

export const TICK_BATCH = 25;

export type TickOptions = {
  webhookKey?: string;
  webhookAllowedHosts?: string[];
  webhookTransport?: WebhookTransport;
};

export type TickResult = {
  schedules: number;
  expirations: number;
  webhooks: number;
  errors?: string[];
};

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Digests equalize lengths, so neither the comparison nor its timing reveals the secret size. */
export function workerSecretMatches(authorization: string | undefined, secret: string) {
  const presented = authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!presented) return false;
  return timingSafeEqual(digest(presented), digest(secret));
}

async function drain(
  name: string,
  errors: string[],
  step: () => Promise<unknown>,
): Promise<number> {
  let processed = 0;
  try {
    for (; processed < TICK_BATCH; processed++) {
      if (!(await step())) break;
    }
  } catch (error) {
    // Each queue is independent; a contended schedule must not starve webhook delivery.
    const code = (error as { code?: string } | null)?.code;
    errors.push(name);
    console.error(`Worker tick ${name} drain failed; will retry`, code ?? 'error');
  }
  return processed;
}

export async function runTick(db: Database, options: TickOptions = {}): Promise<TickResult> {
  const errors: string[] = [];
  const schedules = await drain('schedules', errors, () => processDueRelease(db));
  const expirations = await drain('expirations', errors, () => processExpiration(db));
  const key = options.webhookKey;
  const webhooks = key
    ? await drain('webhooks', errors, () =>
        deliverOne(
          db,
          key,
          options.webhookAllowedHosts ?? [],
          options.webhookTransport ?? sendWebhook,
        ),
      )
    : 0;
  return { schedules, expirations, webhooks, ...(errors.length ? { errors } : {}) };
}
