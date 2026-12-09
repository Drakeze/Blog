import { date, getD1, iso, json, newId } from '@/lib/db';
import { Errors } from '@/lib/errors';
import { slugify } from '@/lib/utils';

import { nextSlug } from './slug';
import type {
  ListPostsParams,
  ListPostsResult,
  Post,
  PostInput,
  PostSummary,
  PostUpdateInput,
} from './types';

type Row = Record<string, string | null>;

function toPost(r: Row): Post {
  return {
    _id: r.id!,
    title: r.title!,
    slug: r.slug!,
    slugHistory: json<string[]>(r.slugHistory, []),
    content: r.content ?? '',
    excerpt: r.excerpt ?? '',
    coverImage: r.coverImage ?? undefined,
    tags: json<string[]>(r.tags, []),
    status: r.status as Post['status'],
    authorId: r.authorId!,
    authorName: r.authorName!,
    authorImageUrl: r.authorImageUrl ?? undefined,
    publishedAt: date(r.publishedAt),
    newsletterSentAt: date(r.newsletterSentAt),
    createdAt: new Date(r.createdAt!),
    updatedAt: new Date(r.updatedAt!),
  };
}

/** Every column except the (large) markdown body. */
const SUMMARY_COLS =
  'id, slug, title, excerpt, coverImage, tags, slugHistory, status, authorId, authorName, authorImageUrl, publishedAt, newsletterSentAt, createdAt, updatedAt';

const hasTag = 'EXISTS (SELECT 1 FROM json_each(posts.tags) WHERE value = ?)';

export async function listPosts(params: ListPostsParams = {}): Promise<ListPostsResult> {
  const page = params.page ?? 1;
  const limit = params.limit ?? 12;

  const where: string[] = [];
  const args: unknown[] = [];
  if (params.status && params.status !== 'all') {
    where.push('status = ?');
    args.push(params.status);
  }
  if (params.tag) {
    where.push(hasTag);
    args.push(params.tag);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const db = await getD1();
  const [rows, count] = await db.batch([
    db
      .prepare(
        `SELECT ${SUMMARY_COLS} FROM posts ${w} ${params.sort === 'updated' ? 'ORDER BY updatedAt DESC' : 'ORDER BY publishedAt IS NULL, publishedAt DESC, createdAt DESC'} LIMIT ? OFFSET ?`
      )
      .bind(...args, limit, (page - 1) * limit),
    db.prepare(`SELECT COUNT(*) AS n FROM posts ${w}`).bind(...args),
  ]);

  return {
    posts: (rows.results as Row[]).map(toPost).map(({ content: _c, ...p }) => p) as PostSummary[],
    total: (count.results[0] as { n: number }).n,
    page,
    limit,
  };
}

export async function getPostBySlug(slug: string): Promise<Post | null> {
  const db = await getD1();
  const row = await db.prepare('SELECT * FROM posts WHERE slug = ?').bind(slug).first<Row>();
  return row ? toPost(row) : null;
}

/** Every published slug - for `generateStaticParams` on the post + tag routes. */
export async function listPublishedSlugs(): Promise<string[]> {
  const db = await getD1();
  const { results } = await db.prepare("SELECT slug FROM posts WHERE status = 'published'").all<{ slug: string }>();
  return results.map((r) => r.slug);
}

/** Distinct tags across published posts, most-used first - for the homepage tag bar. */
export async function listPublishedTags(): Promise<string[]> {
  const db = await getD1();
  const { results } = await db
    .prepare(
      `SELECT j.value AS tag, COUNT(*) AS n FROM posts, json_each(posts.tags) j
       WHERE posts.status = 'published' GROUP BY j.value ORDER BY n DESC, tag ASC`
    )
    .all<{ tag: string }>();
  return results.map((r) => r.tag);
}

/**
 * Resolve a URL slug to its post, following `slugHistory`. `redirect: true`
 * means the request hit a former slug and should 301 to `post.slug`.
 */
export async function resolveSlug(slug: string): Promise<{ post: Post; redirect: boolean } | null> {
  const direct = await getPostBySlug(slug);
  if (direct) return { post: direct, redirect: false };

  const db = await getD1();
  const row = await db
    .prepare('SELECT * FROM posts WHERE EXISTS (SELECT 1 FROM json_each(posts.slugHistory) WHERE value = ?) LIMIT 1')
    .bind(slug)
    .first<Row>();
  return row ? { post: toPost(row), redirect: true } : null;
}

/** Up to `limit` published posts sharing the most tags with `slug`, for "Read next". */
export async function getRelatedPosts(
  slug: string,
  tags: string[],
  limit = 3
): Promise<PostSummary[]> {
  if (tags.length === 0) return [];
  const db = await getD1();
  const marks = tags.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT ${SUMMARY_COLS},
         (SELECT COUNT(*) FROM json_each(posts.tags) WHERE value IN (${marks})) AS shared
       FROM posts
       WHERE slug != ? AND status = 'published' AND shared > 0
       ORDER BY shared DESC, publishedAt DESC LIMIT ?`
    )
    .bind(...tags, slug, limit)
    .all<Row>();
  return results.map(toPost).map(({ content: _c, ...p }) => p) as PostSummary[];
}

export async function createPost(input: PostInput): Promise<Post> {
  const slug = slugify(input.slug ?? input.title);
  if (!slug) throw Errors.badRequest('Could not derive a slug from the title');

  const db = await getD1();
  const taken = await db
    .prepare('SELECT 1 FROM posts WHERE slug = ?1 OR EXISTS (SELECT 1 FROM json_each(posts.slugHistory) WHERE value = ?1)')
    .bind(slug)
    .first();
  if (taken) throw Errors.conflict('A post with this slug already exists');

  const now = new Date();
  const status = input.status ?? 'draft';
  const post: Post = {
    _id: newId(),
    title: input.title,
    slug,
    slugHistory: [],
    content: input.content,
    excerpt: input.excerpt ?? '',
    coverImage: input.coverImage,
    tags: input.tags ?? [],
    status,
    authorId: input.authorId,
    authorName: input.authorName,
    authorImageUrl: input.authorImageUrl,
    publishedAt: status === 'published' ? now : undefined,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await db
      .prepare(
        `INSERT INTO posts (id, slug, title, content, excerpt, coverImage, tags, slugHistory, status, authorId, authorName, authorImageUrl, publishedAt, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        post._id, slug, post.title, post.content, post.excerpt, post.coverImage ?? null,
        JSON.stringify(post.tags), status, post.authorId, post.authorName, post.authorImageUrl ?? null,
        iso(post.publishedAt), iso(now), iso(now)
      )
      .run();
  } catch (err) {
    if (/UNIQUE/i.test(String(err))) throw Errors.conflict('A post with this slug already exists');
    throw err;
  }
  return post;
}

const UPDATABLE = [
  'title',
  'content',
  'excerpt',
  'coverImage',
  'tags',
  'authorName',
  'authorImageUrl',
] as const;

export async function updatePost(slug: string, input: PostUpdateInput): Promise<Post | null> {
  const existing = await getPostBySlug(slug);
  if (!existing) return null;

  const now = new Date();
  const set: Record<string, string | null> = { updatedAt: now.toISOString() };

  for (const key of UPDATABLE) {
    const v = input[key];
    if (v !== undefined) set[key] = key === 'tags' ? JSON.stringify(v) : (v as string | null);
  }

  if (input.status && input.status !== existing.status) {
    set.status = input.status;
    if (input.status === 'published' && !existing.publishedAt) set.publishedAt = now.toISOString();
  }

  const db = await getD1();
  const slugChange = nextSlug(existing.slug, input.slug, existing.slugHistory ?? []);
  if (slugChange) {
    if (await db.prepare('SELECT 1 FROM posts WHERE slug = ?').bind(slugChange.slug).first()) {
      throw Errors.conflict('A post with this slug already exists');
    }
    set.slug = slugChange.slug;
    set.slugHistory = JSON.stringify(slugChange.slugHistory);
  }

  const cols = Object.keys(set);
  try {
    await db
      .prepare(`UPDATE posts SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE slug = ?`)
      .bind(...cols.map((c) => set[c]), slug)
      .run();
  } catch (err) {
    if (/UNIQUE/i.test(String(err))) throw Errors.conflict('A post with this slug already exists');
    throw err;
  }
  return getPostBySlug(set.slug ?? slug);
}

/** Comments/likes/bookmarks go with it via ON DELETE CASCADE (migrations/0001_init.sql). */
export async function deletePost(slug: string): Promise<boolean> {
  const db = await getD1();
  const res = await db.prepare('DELETE FROM posts WHERE slug = ?').bind(slug).run();
  return res.meta.changes > 0;
}

export async function countPosts(filter: { status?: string } = {}): Promise<number> {
  const db = await getD1();
  const row = filter.status
    ? await db.prepare('SELECT COUNT(*) AS n FROM posts WHERE status = ?').bind(filter.status).first<{ n: number }>()
    : await db.prepare('SELECT COUNT(*) AS n FROM posts').first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Atomically reserve the newsletter-send slot. Returns `false` if the post was
 * already sent (or reserved by a racing request) - the caller 409s. This is the
 * real double-send guard; a plain `post.newsletterSentAt` read is only a fast path.
 *
 * ponytail: on a failed send the slot stays claimed - the admin re-sends with
 * `force` after checking `EmailLog`. Auto-releasing it would risk double
 * delivery when a batch send failed partway.
 */
export async function claimNewsletterSend(slug: string): Promise<boolean> {
  const db = await getD1();
  const res = await db
    .prepare('UPDATE posts SET newsletterSentAt = ? WHERE slug = ? AND newsletterSentAt IS NULL')
    .bind(new Date().toISOString(), slug)
    .run();
  return res.meta.changes > 0;
}
