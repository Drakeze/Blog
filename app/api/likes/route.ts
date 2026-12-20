import { apiError, apiOk } from '@/lib/api';
import { add, getLikeState, remove } from '@/lib/domains/likes/service';
import { likeInputSchema, likeStateQuerySchema } from '@/lib/domains/likes/validators';
import { Errors } from '@/lib/errors';
import { captureServerEvent } from '@/lib/posthog-server';
import { clientIp, isRateLimited } from '@/lib/rate-limit';

/** Writes only (like/unlike); reading the count stays unthrottled. 30 per IP per minute. */
async function throttle(req: Request) {
  if (await isRateLimited(`likes:${clientIp(req)}`, 30, 60)) throw Errors.tooMany();
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const { postSlug, fingerprint } = likeStateQuerySchema.parse(
      Object.fromEntries(searchParams)
    );
    return apiOk(await getLikeState(postSlug, fingerprint));
  } catch (err) {
    return apiError(err);
  }
}

export async function POST(req: Request) {
  try {
    await throttle(req);
    const { postSlug, fingerprint } = likeInputSchema.parse(await req.json());
    await add({ postSlug, fingerprint });
    captureServerEvent({
      distinctId: fingerprint,
      event: 'server_post_liked',
      properties: { post_slug: postSlug },
    });
    return apiOk({ liked: true });
  } catch (err) {
    return apiError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    await throttle(req);
    const { searchParams } = new URL(req.url);
    const { postSlug, fingerprint } = likeInputSchema.parse(Object.fromEntries(searchParams));
    await remove({ postSlug, fingerprint });
    return apiOk({ liked: false });
  } catch (err) {
    return apiError(err);
  }
}
