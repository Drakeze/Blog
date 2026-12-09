import type { MetadataRoute } from 'next';

import { getD1 } from '@/lib/db';
import { publicEnv } from '@/lib/env';

// Rendered on request, not at build - needs the DB, and the build must not
// depend on the database.
export const dynamic = 'force-dynamic';

const base = (publicEnv.NEXT_PUBLIC_SITE_URL || 'https://blog.drakeze.com').replace(/\/$/, '');

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  let posts: { slug: string; updatedAt: string | null; publishedAt: string | null }[] = [];
  try {
    const db = await getD1();
    posts = (
      await db
        .prepare("SELECT slug, updatedAt, publishedAt FROM posts WHERE status = 'published'")
        .all<(typeof posts)[number]>()
    ).results;
  } catch (err) {
    // Still serve the homepage entry if the DB is down.
    console.error('[sitemap] failed to load posts', err);
  }

  const postEntries: MetadataRoute.Sitemap = posts.map((p) => ({
    url: `${base}/${p.slug}`,
    lastModified: new Date(p.updatedAt ?? p.publishedAt ?? Date.now()),
    changeFrequency: 'monthly',
    priority: 0.7,
  }));

  return [
    { url: base, lastModified: new Date(), changeFrequency: 'daily', priority: 1 },
    ...postEntries,
  ];
}
