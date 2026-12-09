import { listPosts } from '@/lib/domains/posts/service';
import { publicEnv } from '@/lib/env';

// Rendered on request, not at build - the feed needs the DB and the build must
// not depend on the database. CDN-cached via the response header.
export const dynamic = 'force-dynamic';

const base = (publicEnv.NEXT_PUBLIC_SITE_URL || 'https://blog.drakeze.com').replace(/\/$/, '');

function escapeXml(s: string): string {
  return s.replace(
    /[<>&'"]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!
  );
}

export async function GET() {
  let posts: Awaited<ReturnType<typeof listPosts>>['posts'] = [];
  try {
    posts = (await listPosts({ status: 'published', limit: 50 })).posts;
  } catch (err) {
    // A DB blip should serve an empty feed briefly, not a 500 that feed readers cache as an error.
    console.error('[feed.xml] failed to load posts', err);
  }

  const items = posts
    .map((p) => {
      const url = `${base}/${p.slug}`;
      const date = (p.publishedAt ?? p.createdAt ?? new Date()).toUTCString();
      return `    <item>
      <title>${escapeXml(p.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <pubDate>${date}</pubDate>
      <description>${escapeXml(p.excerpt)}</description>
    </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Thinking Out Loud</title>
    <link>${base}</link>
    <description>My Public Blog talking about recent builds and learning</description>
    <language>en</language>
    <atom:link href="${base}/feed.xml" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': posts.length
        ? 'public, s-maxage=3600, stale-while-revalidate=86400'
        : 'public, s-maxage=60',
    },
  });
}
