import { date, getD1, newId } from '@/lib/db';
import { Errors } from '@/lib/errors';

import type { Bookmark, BookmarkInput } from './types';

type Row = Record<string, string | null>;

const toBookmark = (r: Row): Bookmark => ({
  _id: r.id!,
  userId: r.userId!,
  postSlug: r.postSlug!,
  postTitle: r.postTitle!,
  postExcerpt: r.postExcerpt!,
  postCoverImage: r.postCoverImage ?? undefined,
  createdAt: date(r.createdAt)!,
});

export async function listByUser(userId: string): Promise<Bookmark[]> {
  const db = await getD1();
  const { results } = await db
    .prepare('SELECT * FROM bookmarks WHERE userId = ? ORDER BY createdAt DESC')
    .bind(userId)
    .all<Row>();
  return results.map(toBookmark);
}

/** Idempotent on UNIQUE(userId, postSlug). 404s if the post isn't published. */
export async function add(userId: string, input: BookmarkInput): Promise<Bookmark> {
  const db = await getD1();
  if (!(await db.prepare("SELECT 1 FROM posts WHERE slug = ? AND status = 'published'").bind(input.postSlug).first())) {
    throw Errors.notFound('Post not found');
  }
  await db
    .prepare(
      'INSERT OR IGNORE INTO bookmarks (id, userId, postSlug, postTitle, postExcerpt, postCoverImage, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(newId(), userId, input.postSlug, input.postTitle, input.postExcerpt, input.postCoverImage ?? null, new Date().toISOString())
    .run();
  const row = await db
    .prepare('SELECT * FROM bookmarks WHERE userId = ? AND postSlug = ?')
    .bind(userId, input.postSlug)
    .first<Row>();
  return toBookmark(row!);
}

export async function remove(userId: string, postSlug: string): Promise<void> {
  const db = await getD1();
  await db.prepare('DELETE FROM bookmarks WHERE userId = ? AND postSlug = ?').bind(userId, postSlug).run();
}
