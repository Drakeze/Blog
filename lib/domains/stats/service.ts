import { getD1 } from '@/lib/db';
import { listPosts } from '@/lib/domains/posts/service';
import type { PostSummary } from '@/models/post';

export interface DayCount {
  /** `YYYY-MM-DD` (UTC). */
  day: string;
  count: number;
}

export interface AdminOverview {
  posts: { published: number; drafts: number };
  subscribers: { confirmed: number; pending: number };
  engagement: { likes: number; comments: number; likesLast7: number; likesLast30: number };
  /** Newest first, content stripped. */
  recentPosts: PostSummary[];
  /** Subscriber sign-ups per day for the last 30 days, oldest first, gap-filled with zeros. */
  subscriberGrowth: DayCount[];
}

function daysAgo(n: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

type Table = 'likes' | 'comments' | 'subscribers';

/** Per-UTC-day counts of a `createdAt` table since `since`, gap-filled to `days` buckets. */
async function dailyCounts(table: Table, since: Date, days: number): Promise<DayCount[]> {
  const db = await getD1();
  const { results } = await db
    .prepare(
      `SELECT substr(createdAt, 1, 10) AS day, COUNT(*) AS count FROM ${table} WHERE createdAt >= ? GROUP BY day`
    )
    .bind(since.toISOString())
    .all<{ day: string; count: number }>();

  const byDay = new Map(results.map((r) => [r.day, r.count]));
  const out: DayCount[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = daysAgo(i).toISOString().slice(0, 10);
    out.push({ day, count: byDay.get(day) ?? 0 });
  }
  return out;
}

export interface Analytics {
  likesByDay: DayCount[];
  commentsByDay: DayCount[];
  /** Most-liked published posts, top 10. */
  topPosts: { slug: string; title: string; likes: number }[];
}

export async function getAnalytics(): Promise<Analytics> {
  const db = await getD1();
  const since = daysAgo(29);

  const [likesByDay, commentsByDay, top] = await Promise.all([
    dailyCounts('likes', since, 30),
    dailyCounts('comments', since, 30),
    db
      .prepare(
        `SELECT l.postSlug AS slug, COALESCE(p.title, l.postSlug) AS title, COUNT(*) AS likes
         FROM likes l LEFT JOIN posts p ON p.slug = l.postSlug
         GROUP BY l.postSlug ORDER BY likes DESC LIMIT 10`
      )
      .all<{ slug: string; title: string; likes: number }>(),
  ]);

  return { likesByDay, commentsByDay, topPosts: top.results };
}

export async function getAdminOverview(): Promise<AdminOverview> {
  const db = await getD1();
  const n = (sql: string, ...args: unknown[]) =>
    db
      .prepare(sql)
      .bind(...args)
      .first<{ n: number }>()
      .then((r) => r?.n ?? 0);

  const [
    published,
    drafts,
    confirmed,
    pending,
    likeTotal,
    commentTotal,
    likesLast7,
    likesLast30,
    recent,
    subscriberGrowth,
  ] = await Promise.all([
    n("SELECT COUNT(*) AS n FROM posts WHERE status = 'published'"),
    n("SELECT COUNT(*) AS n FROM posts WHERE status = 'draft'"),
    n('SELECT COUNT(*) AS n FROM subscribers WHERE confirmed = 1'),
    n('SELECT COUNT(*) AS n FROM subscribers WHERE confirmed = 0'),
    n('SELECT COUNT(*) AS n FROM likes'),
    n('SELECT COUNT(*) AS n FROM comments'),
    n('SELECT COUNT(*) AS n FROM likes WHERE createdAt >= ?', daysAgo(7).toISOString()),
    n('SELECT COUNT(*) AS n FROM likes WHERE createdAt >= ?', daysAgo(30).toISOString()),
    listPosts({ status: 'all', limit: 6, sort: 'updated' }),
    dailyCounts('subscribers', daysAgo(29), 30),
  ]);

  return {
    posts: { published, drafts },
    subscribers: { confirmed, pending },
    engagement: { likes: likeTotal, comments: commentTotal, likesLast7, likesLast30 },
    recentPosts: recent.posts,
    subscriberGrowth,
  };
}
