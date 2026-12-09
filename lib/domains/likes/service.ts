import { getD1, newId } from '@/lib/db';
import { Errors } from '@/lib/errors';

import type { LikeInput } from './types';

/**
 * Anonymous, fingerprint-scoped like. Race-safe via UNIQUE(fingerprint, postSlug).
 * The route rate-limits per IP; a delete only ever touches the row for the
 * caller's own fingerprint.
 *
 * ponytail: the count is still inflatable by rotating the client fingerprint
 * within the rate limit - signed tokens are the fix, not worth the infra yet.
 */
export async function add({ postSlug, fingerprint }: LikeInput): Promise<void> {
  const db = await getD1();
  const post = await db
    .prepare("SELECT 1 FROM posts WHERE slug = ? AND status = 'published'")
    .bind(postSlug)
    .first();
  if (!post) throw Errors.notFound('Post not found');

  await db
    .prepare('INSERT OR IGNORE INTO likes (id, fingerprint, postSlug, createdAt) VALUES (?, ?, ?, ?)')
    .bind(newId(), fingerprint, postSlug, new Date().toISOString())
    .run();
}

export async function remove({ postSlug, fingerprint }: LikeInput): Promise<void> {
  const db = await getD1();
  await db.prepare('DELETE FROM likes WHERE fingerprint = ? AND postSlug = ?').bind(fingerprint, postSlug).run();
}

/** Public like count + whether this fingerprint has liked - the post page's initial state. */
export async function getLikeState(
  postSlug: string,
  fingerprint?: string
): Promise<{ count: number; liked: boolean }> {
  const db = await getD1();
  const row = await db
    .prepare(
      'SELECT COUNT(*) AS n, COALESCE(SUM(fingerprint = ?), 0) AS mine FROM likes WHERE postSlug = ?'
    )
    .bind(fingerprint ?? '', postSlug)
    .first<{ n: number; mine: number }>();
  return { count: row?.n ?? 0, liked: (row?.mine ?? 0) > 0 };
}
