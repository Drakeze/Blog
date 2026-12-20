import { date, getD1, isId, iso, isUniqueError, newId } from '@/lib/db';

import type { SubscribeInput, Subscriber, SubscriberStatus } from './types';

type Row = Record<string, string | number | null>;

export function toSubscriber(r: Row): Subscriber {
  return {
    _id: r.id as string,
    email: r.email as string,
    userId: (r.userId as string) ?? undefined,
    confirmed: r.confirmed === 1,
    confirmToken: (r.confirmToken as string) ?? undefined,
    confirmedAt: date(r.confirmedAt as string),
    unsubscribeToken: r.unsubscribeToken as string,
    createdAt: new Date(r.createdAt as string),
  };
}

const WHERE: Record<SubscriberStatus, string> = {
  all: '',
  confirmed: 'WHERE confirmed = 1',
  pending: 'WHERE confirmed = 0',
};

export async function listSubscribers(status: SubscriberStatus = 'all'): Promise<Subscriber[]> {
  const db = await getD1();
  const { results } = await db
    .prepare(`SELECT * FROM subscribers ${WHERE[status]} ORDER BY createdAt DESC`)
    .all<Row>();
  return results.map(toSubscriber);
}

export async function countConfirmed(): Promise<number> {
  const db = await getD1();
  const row = await db.prepare('SELECT COUNT(*) AS n FROM subscribers WHERE confirmed = 1').first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Double opt-in step 1: insert a pending (`confirmed: false`) subscriber with a
 * fresh `confirmToken`. Idempotent - an existing row is returned untouched with
 * `created: false` so the caller knows whether to send a confirmation email.
 */
export async function subscribe(
  input: SubscribeInput
): Promise<{ created: boolean; subscriber: Subscriber }> {
  const db = await getD1();
  const email = input.email.trim().toLowerCase();

  const find = async () =>
    (await db.prepare('SELECT * FROM subscribers WHERE email = ?').bind(email).first<Row>()) ?? null;

  const existing = await find();
  if (existing) return { created: false, subscriber: toSubscriber(existing) };

  const subscriber: Subscriber = {
    _id: newId(),
    email,
    userId: input.userId,
    confirmed: false,
    confirmToken: crypto.randomUUID(),
    unsubscribeToken: crypto.randomUUID(),
    createdAt: new Date(),
  };

  try {
    await db
      .prepare(
        'INSERT INTO subscribers (id, email, userId, confirmed, confirmToken, unsubscribeToken, createdAt) VALUES (?, ?, ?, 0, ?, ?, ?)'
      )
      .bind(subscriber._id, email, input.userId ?? null, subscriber.confirmToken, subscriber.unsubscribeToken, iso(subscriber.createdAt))
      .run();
    return { created: true, subscriber };
  } catch (err) {
    // UNIQUE(email) - a racing duplicate submit lands here.
    if (isUniqueError(err)) {
      const row = await find();
      if (row) return { created: false, subscriber: toSubscriber(row) };
    }
    throw err;
  }
}

/**
 * Double opt-in step 2: flip `confirmed` and clear the token. Returns `null` for
 * an unknown/spent token (a second click on the same link also lands here - the
 * token was cleared on the first).
 */
export async function confirmSubscriber(token: string): Promise<Subscriber | null> {
  const db = await getD1();
  const row = await db
    .prepare(
      'UPDATE subscribers SET confirmed = 1, confirmedAt = ?, confirmToken = NULL WHERE confirmToken = ? RETURNING *'
    )
    .bind(new Date().toISOString(), token)
    .first<Row>();
  return row ? toSubscriber(row) : null;
}

/** Atomic - a double-click can't race a select against the delete. */
export async function unsubscribe(token: string): Promise<Subscriber | null> {
  const db = await getD1();
  const row = await db
    .prepare('DELETE FROM subscribers WHERE unsubscribeToken = ? RETURNING *')
    .bind(token)
    .first<Row>();
  return row ? toSubscriber(row) : null;
}

/** Admin: hard-delete one subscriber by id. Returns false for an unknown/invalid id. */
export async function removeSubscriberById(id: string): Promise<boolean> {
  if (!isId(id)) return false;
  const db = await getD1();
  const res = await db.prepare('DELETE FROM subscribers WHERE id = ?').bind(id).run();
  return res.meta.changes === 1;
}

/**
 * Admin: re-issue the confirmation email for a pending subscriber. Regenerates
 * `confirmToken` (covers rows whose token was already cleared) and returns the
 * address + token for the caller to send. `null` = unknown id or already confirmed.
 */
export async function refreshConfirmToken(
  id: string
): Promise<{ email: string; token: string } | null> {
  if (!isId(id)) return null;
  const db = await getD1();
  const token = crypto.randomUUID();
  const row = await db
    .prepare('UPDATE subscribers SET confirmToken = ? WHERE id = ? AND confirmed = 0 RETURNING email')
    .bind(token, id)
    .first<{ email: string }>();
  return row ? { email: row.email, token } : null;
}
