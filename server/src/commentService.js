import { getDb } from './db.js';
import { ApiError } from './errors.js';
import { getAccessiblePost } from './postService.js';

const COMMENT_SELECT = `
  SELECT c.id, c.post_id, c.author_id, c.parent_id, c.body_md, c.visibility,
         c.deleted_at, c.deleted_by, c.moderation_note, c.created_at,
         u.nickname AS author_nickname, u.avatar_seed AS author_avatar_seed, u.avatar_id AS author_avatar_id,
         u.role AS author_role
    FROM comments c
    LEFT JOIN users u ON u.id = c.author_id
`;

function commentDto(row, viewer) {
  const viewerId = viewer?.id ?? 0;
  const isAuthor = Number(row.author_id) === viewerId;
  const isAdmin = viewer?.role === 'admin';
  const isDeleted = Boolean(row.deleted_at);
  const hiddenByVisibility = row.visibility === 'private' && !isAuthor && !isAdmin;
  const hidden = isDeleted || hiddenByVisibility;
  return {
    id: Number(row.id),
    postId: Number(row.post_id),
    parentId: row.parent_id ? Number(row.parent_id) : null,
    body: hidden ? null : row.body_md,
    createdAt: row.created_at,
    isDeleted,
    isHidden: hiddenByVisibility,
    visibility: isAuthor || isAdmin ? row.visibility : undefined,
    author:
      hidden || !row.author_id
        ? null
        : {
            id: Number(row.author_id),
            nickname: row.author_nickname,
            avatarSeed: row.author_avatar_seed,
            avatarId: row.author_avatar_id ?? null,
            role: row.author_role,
          },
  };
}

export function listComments(postId, viewer) {
  getAccessiblePost(postId, viewer);
  const rows = getDb()
    .prepare(`${COMMENT_SELECT} WHERE c.post_id = ? ORDER BY c.created_at ASC, c.id ASC`)
    .all(postId);
  return rows.map((row) => commentDto(row, viewer));
}

export function getCommentRow(commentId) {
  return getDb().prepare(`${COMMENT_SELECT} WHERE c.id = ?`).get(commentId);
}

export function createComment({ postId, parentId, body, viewer }) {
  const db = getDb();
  const post = getAccessiblePost(postId, viewer);
  if (post.isDeleted) throw new ApiError(404, 'POST_NOT_FOUND', '帖子不存在。');

  if (parentId) {
    const parent = getCommentRow(parentId);
    if (!parent || Number(parent.post_id) !== Number(postId)) {
      throw new ApiError(400, 'PARENT_NOT_FOUND', '要回复的评论不存在。');
    }
    if (parent.deleted_at) {
      throw new ApiError(400, 'PARENT_DELETED', '该评论已被删除，无法回复。');
    }
    if (
      parent.visibility === 'private' &&
      Number(parent.author_id) !== viewer.id &&
      viewer.role !== 'admin'
    ) {
      throw new ApiError(400, 'PARENT_NOT_VISIBLE', '无法回复一条不可见的评论。');
    }
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO comments (post_id, author_id, parent_id, body_md, visibility, created_at)
       VALUES (?, ?, ?, ?, 'public', ?)`,
    )
    .run(postId, viewer.id, parentId || null, body, now);
  const id = Number(result.lastInsertRowid);
  return commentDto(getCommentRow(id), viewer);
}

export function canDeleteComment(row, viewer) {
  return Boolean(
    viewer &&
      row &&
      !row.deleted_at &&
      (Number(row.author_id) === viewer.id || viewer.role === 'admin'),
  );
}

export function deleteOwnComment(commentId, viewer) {
  const row = getCommentRow(commentId);
  if (!row || row.deleted_at) {
    throw new ApiError(404, 'COMMENT_NOT_FOUND', '评论不存在或已被删除。');
  }
  if (Number(row.author_id) !== viewer.id) {
    throw new ApiError(403, 'FORBIDDEN', '只能删除自己发布的评论。');
  }
  return row;
}
