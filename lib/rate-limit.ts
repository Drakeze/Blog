import { getD1 } from './db';

/**
 * Shared fixed-window limiter backed by D1, so it holds across isolates (an
 * in-memory map doesn't on Workers). Returns true when `key` is over `max` per
 * `windowSec`. Fails open: a DB hiccup must not take the endpoint down.
 */
export async function isRateLimited(key: string, max: number, windowSec: number): Promise<boolean> {
  try {
    const db = await getD1();
    const window = Math.floor(Date.now() / 1000 / windowSec);
    const row = await db
      .prepare(
        'INSERT INTO rate_limits (key, window, count) VALUES (?, ?, 1) ON CONFLICT(key, window) DO UPDATE SET count = count + 1 RETURNING count'
      )
      .bind(key, window)
      .first<{ count: number }>();
    // Opportunistic cleanup of old windows (cheap, indexed by PK prefix scan is fine at this size).
    if (Math.random() < 0.02) {
      await db.prepare('DELETE FROM rate_limits WHERE window < ?').bind(window - 1).run();
    }
    return (row?.count ?? 0) > max;
  } catch (err) {
    console.error('[rate-limit]', err);
    return false;
  }
}

/** Best-effort client key. cf-connecting-ip is set by Cloudflare and not client-spoofable. */
export function clientIp(req: Request): string {
  return req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
}
