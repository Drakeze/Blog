import { getD1, json } from './db';

export interface SearchHit {
  slug: string;
  title: string;
  excerpt: string;
  coverImage?: string;
  tags: string[];
  publishedAt?: Date;
  score: number;
  /** Body fragment around the match; matched spans are wrapped in \u0001 … \u0002. Empty if the match was only in title/excerpt/tags. */
  snippet: string;
}

/**
 * Full-text search over published posts via the `posts_fts` FTS5 table
 * (migrations/0001_init.sql). Every word is a prefix match, all words must hit,
 * ranked by bm25 with title weighted highest.
 *
 * ponytail: no typo tolerance (Atlas fuzzy matching is gone) - add a trigram
 * index if misspelled queries turn out to matter.
 */
export async function searchPosts(q: string, limit = 20): Promise<SearchHit[]> {
  // Letters/digits only, so user input can never be FTS5 query syntax.
  const words = q.match(/[\p{L}\p{N}]+/gu)?.slice(0, 8);
  if (!words?.length) return [];
  const match = words.map((w) => `"${w}"*`).join(' ');

  const db = await getD1();
  const { results } = await db
    .prepare(
      `SELECT p.slug, p.title, p.excerpt, p.coverImage, p.tags, p.publishedAt,
              -bm25(posts_fts, 10, 3, 1, 5) AS score,
              snippet(posts_fts, 2, char(1), char(2), '…', 24) AS snippet
       FROM posts_fts JOIN posts p ON p.rowid = posts_fts.rowid
       WHERE posts_fts MATCH ? AND p.status = 'published'
       ORDER BY bm25(posts_fts, 10, 3, 1, 5) LIMIT ?`
    )
    .bind(match, limit)
    .all<Record<string, string | number | null>>();

  return results.map((r) => ({
    slug: r.slug as string,
    title: r.title as string,
    excerpt: r.excerpt as string,
    coverImage: (r.coverImage as string) ?? undefined,
    tags: json<string[]>(r.tags as string, []),
    publishedAt: r.publishedAt ? new Date(r.publishedAt as string) : undefined,
    score: r.score as number,
    snippet: String(r.snippet ?? ''),
  }));
}
