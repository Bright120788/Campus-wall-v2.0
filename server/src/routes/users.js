import { Router } from 'express';
import { getDb } from '../db.js';
import { ApiError } from '../errors.js';
import { listPosts } from '../postService.js';
import { audit, requireActive, requireAuth } from '../security.js';
import { relationshipFor, socialId } from '../social.js';
import { UPLOAD_ID_PATTERN } from '../uploads.js';
import { pagination } from '../utils.js';

export const usersRouter = Router();

function loadUser(rawId) {
  const id = socialId(rawId);
  if (!id) throw new ApiError(404, 'USER_NOT_FOUND', '这位同学还没有加入校园墙。');
  const row = getDb()
    .prepare(
      `SELECT id, nickname, avatar_seed, avatar_id, role, status, created_at
         FROM users WHERE id = ?`,
    )
    .get(id);
  if (!row) throw new ApiError(404, 'USER_NOT_FOUND', '这位同学还没有加入校园墙。');
  return row;
}

usersRouter.get('/users/:id', requireAuth, (req, res) => {
  const row = loadUser(req.params.id);
  const isSelf = Number(row.id) === req.auth.user.id;
  const db = getDb();
  const postScope = isSelf
    ? "p.deleted_at IS NULL AND p.author_id = ?"
    : "p.deleted_at IS NULL AND p.visibility = 'public' AND p.author_id = ?";

  const posts = db.prepare(`SELECT COUNT(*) AS n FROM posts p WHERE ${postScope}`).get(row.id).n;
  const likes = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN v.value = 1 THEN 1 ELSE 0 END), 0) AS n
         FROM votes v JOIN posts p ON p.id = v.post_id
        WHERE ${postScope}`,
    )
    .get(row.id).n;
  const comments = db
    .prepare(
      `SELECT COUNT(*) AS n
         FROM comments c JOIN posts p ON p.id = c.post_id
        WHERE c.author_id = ? AND c.deleted_at IS NULL
          AND p.deleted_at IS NULL AND p.visibility = 'public'
          AND c.visibility = 'public'`,
    )
    .get(row.id).n;

  res.json({
    user: {
      id: Number(row.id),
      nickname: row.nickname,
      avatarSeed: row.avatar_seed,
      avatarId: row.avatar_id,
      relationship: relationshipFor(db, req.auth.user.id, row.id, row.status),
      role: row.role,
      createdAt: row.created_at,
      isSelf,
      stats: { posts, likes, comments },
    },
  });
});

usersRouter.get('/users/:id/posts', requireAuth, (req, res) => {
  const { id } = loadUser(req.params.id);
  const { page, pageSize } = pagination(req.query, { defaultLimit: 10, maxLimit: 30 });
  const data = listPosts({
    viewer: req.auth.user,
    authorId: id,
    page,
    pageSize,
    sort: 'latest',
  });
  res.json(data);
});

usersRouter.get('/users/:id/likes', requireAuth, (req, res) => {
  const { id } = loadUser(req.params.id);
  const viewerId = req.auth.user.id;
  const { page, pageSize, offset } = pagination(req.query, { defaultLimit: 8, maxLimit: 30 });
  const rows = getDb().prepare(`SELECT p.id, p.title
    FROM votes v JOIN posts p ON p.id = v.post_id
    WHERE v.user_id = ? AND v.value = 1 AND p.deleted_at IS NULL
      AND (p.visibility = 'public' OR (v.user_id = ? AND p.author_id = ?))
    ORDER BY v.created_at DESC, p.id DESC LIMIT ? OFFSET ?`).all(id, viewerId, viewerId, pageSize + 1, offset);
  res.json({ items: rows.slice(0, pageSize), page, hasMore: rows.length > pageSize });
});

usersRouter.patch('/users/me/avatar', requireActive, (req, res) => {
  const db = getDb();
  const { id: viewerId } = req.auth.user;
  const avatarId = req.body?.avatarId;
  if (avatarId !== null && (typeof avatarId !== 'string' || !UPLOAD_ID_PATTERN.test(avatarId))) {
    throw new ApiError(400, 'INVALID_AVATAR', '请选择已裁剪的头像。');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (avatarId && !db.prepare("SELECT 1 FROM uploads WHERE id = ? AND purpose = 'avatar' AND owner_id = ?").get(avatarId, viewerId)) {
      throw new ApiError(404, 'AVATAR_NOT_FOUND', '头像文件不存在。');
    }
    db.prepare('UPDATE users SET avatar_id = ? WHERE id = ?').run(avatarId, viewerId);
    audit(req, 'profile.avatar', 'user', viewerId, { avatarId });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  res.json({ avatarId });
});
