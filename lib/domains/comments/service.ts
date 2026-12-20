import { date, getD1, isId, newId } from '@/lib/db';
import { Errors } from '@/lib/errors';

import type { Comment, CreateCommentInput } from './types';

type Row = Record<string, string | null>;

function toComment(r: Row): Comment {
  return {
    _id: r.id!,
    postId: r.postId!,
    userId: r.userId!,
    userDisplayName: r.userDisplayName!,
    userImageUrl: r.userImageUrl ?? undefined,
    content: r.content!,
    parentId: r.parentId ?? undefined,
    createdAt: date(r.createdAt)!,
    updatedAt: date(r.updatedAt)!,
  };
}

export async function listByPost(postId: string): Promise<Comment[]> {
  const db = await getD1();
  const { results } = await db
    .prepare('SELECT * FROM comments WHERE postId = ? ORDER BY createdAt ASC')
    .bind(postId)
    .all<Row>();
  return results.map(toComment);
}

export async function getById(id: string): Promise<Comment | null> {
  if (!isId(id)) return null;
  const db = await getD1();
  const row = await db.prepare('SELECT * FROM comments WHERE id = ?').bind(id).first<Row>();
  return row ? toComment(row) : null;
}

/** Throws not-found if the post (or the parent, which must belong to the same post) doesn't exist. */
export async function create(input: CreateCommentInput): Promise<Comment> {
  const db = await getD1();
  if (!(await db.prepare("SELECT 1 FROM posts WHERE slug = ? AND status = 'published'").bind(input.postId).first())) {
    throw Errors.notFound('Post not found');
  }
  if (input.parentId) {
    const parent = isId(input.parentId) ? await getById(input.parentId) : null;
    if (!parent || parent.postId !== input.postId) throw Errors.notFound('Parent comment not found');
  }

  const now = new Date();
  const comment: Comment = {
    _id: newId(),
    postId: input.postId,
    userId: input.userId,
    userDisplayName: input.userDisplayName,
    userImageUrl: input.userImageUrl,
    content: input.content.trim(),
    parentId: input.parentId ?? undefined,
    createdAt: now,
    updatedAt: now,
  };
  await db
    .prepare(
      'INSERT INTO comments (id, postId, userId, userDisplayName, userImageUrl, content, parentId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      comment._id, comment.postId, comment.userId, comment.userDisplayName, comment.userImageUrl ?? null,
      comment.content, comment.parentId ?? null, now.toISOString(), now.toISOString()
    )
    .run();
  return comment;
}

/** Owner-or-admin only. Replies at every depth go with it (FK cascade). Throws `AppError` on bad id / missing / forbidden. */
export async function remove(
  id: string,
  actor: { userId: string; isAdmin: boolean }
): Promise<void> {
  if (!isId(id)) throw Errors.badRequest('Invalid comment id');
  const comment = await getById(id);
  if (!comment) throw Errors.notFound('Comment not found');
  if (comment.userId !== actor.userId && !actor.isAdmin) throw Errors.forbidden();

  const db = await getD1();
  await db.prepare('DELETE FROM comments WHERE id = ?').bind(id).run();
}
