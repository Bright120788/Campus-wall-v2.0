import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.js';
import { ApiError } from '../errors.js';
import { audit, rateLimit, requireAuth } from '../security.js';
import { notify } from '../social.js';
import { nowIso, pagination } from '../utils.js';
import { validate } from '../validation.js';

export const postAppealRouter = Router();
export const adminPostAppealRouter = Router(); // Mount only behind admin auth.

const submitSchema = z.object({ reason: z.string().trim().min(1).max(500) });
const reviewSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(500).default(''),
}).refine((data) => data.decision !== 'reject' || Boolean(data.note), {
  path: ['note'], message: '请填写驳回理由。',
});

function positiveId(value) {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id < 1) {
    throw new ApiError(404, 'NOT_FOUND', '内容不存在。');
  }
  return id;
}

export function moderationTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function ownedPrivatePost(db, postId, actorId) {
  const row = db.prepare(`SELECT id, author_id, title FROM posts
    WHERE id = ? AND author_id = ? AND visibility = 'private' AND deleted_at IS NULL`).get(postId, actorId);
  if (!row) throw new ApiError(404, 'PRIVATE_POST_NOT_FOUND', '此帖子不存在或不能申诉。');
  return row;
}

const appealColumns = `id, reason, status, created_at AS createdAt, handled_at AS handledAt,
  resolution_note AS resolutionNote`;

postAppealRouter.get('/posts/:id/visibility-appeal', requireAuth, (req, res) => {
  const postId = positiveId(req.params.id);
  const userId = req.auth.user.id;
  const db = getDb();
  ownedPrivatePost(db, postId, userId);
  const appeal = db.prepare(`SELECT ${appealColumns} FROM post_appeals
    WHERE post_id = ? AND author_id = ? ORDER BY id DESC LIMIT 1`).get(postId, userId);
  res.json({ appeal: appeal || null });
});

postAppealRouter.post('/posts/:id/visibility-appeal', requireAuth,
  rateLimit({ windowMs: 60 * 60_000, max: 10, key: (req) => req.auth.user.id }), (req, res) => {
    const postId = positiveId(req.params.id);
    const { reason } = validate(submitSchema, req.body);
    const userId = req.auth.user.id;
    const db = getDb();
    const appeal = moderationTransaction(db, () => {
      ownedPrivatePost(db, postId, userId);
      if (db.prepare("SELECT 1 FROM post_appeals WHERE post_id = ? AND status = 'pending'").get(postId)) {
        throw new ApiError(409, 'APPEAL_PENDING', '该帖子已有待处理的申诉。');
      }
      const result = db.prepare('INSERT INTO post_appeals(post_id, author_id, reason, created_at) VALUES (?, ?, ?, ?)')
        .run(postId, userId, reason, nowIso());
      const id = Number(result.lastInsertRowid);
      audit(req, 'post.appeal.submit', 'post', postId, { appealId: id });
      return db.prepare(`SELECT ${appealColumns} FROM post_appeals WHERE id = ?`).get(id);
    });
    res.status(201).json({ appeal });
  });

adminPostAppealRouter.get('/', (req, res) => {
  const db = getDb();
  const { page, pageSize } = pagination(req.query, { defaultLimit: 12, maxLimit: 50 });
  const status = ['pending', 'approved', 'rejected', 'all'].includes(req.query.status) ? req.query.status : 'pending';
  const where = status === 'all' ? '' : 'WHERE a.status = ?';
  const args = status === 'all' ? [] : [status];
  const { n: total } = db.prepare(`SELECT COUNT(*) AS n FROM post_appeals a ${where}`).get(...args);
  const items = db.prepare(`SELECT a.id, a.reason, a.status, a.created_at AS createdAt, a.handled_at AS handledAt,
      a.resolution_note AS resolutionNote, p.id AS postId, p.title, p.body_md AS body,
      p.visibility, p.deleted_at AS deletedAt, u.nickname, handler.nickname AS handledBy
    FROM post_appeals a JOIN posts p ON p.id = a.post_id JOIN users u ON u.id = a.author_id
    LEFT JOIN users handler ON handler.id = a.handled_by ${where}
    ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...args, pageSize, (page - 1) * pageSize);
  res.json({ items, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
});

// Caller must hold moderationTransaction. Used also for manual actions to avoid stale appeals.
function closeAppeal(db, req, appeal, status, note, source) {
  db.prepare(`UPDATE post_appeals SET status = ?, handled_at = ?, handled_by = ?, resolution_note = ?
    WHERE id = ? AND status = 'pending'`).run(status, nowIso(), req.auth.user.id, note, appeal.id);
  audit(req, status === 'approved' ? 'post.appeal.approve' : 'post.appeal.reject', 'post', appeal.post_id,
    { appealId: appeal.id, note, source });
  notify(db, appeal.author_id, {
    title: status === 'approved' ? '帖子公开申诉已通过' : '帖子公开申诉已驳回',
    body: `「${appeal.title}」${status === 'approved' ? '已恢复公开。' : '：'}${note}`,
    href: appeal.deleted_at ? undefined : `/post/${appeal.post_id}`,
  });
}

export function closeAppealForModeration(db, req, postId, action) {
  if (!['public', 'delete'].includes(action)) return;
  const appeal = db.prepare(`SELECT a.*, p.title, p.deleted_at FROM post_appeals a
    JOIN posts p ON p.id = a.post_id WHERE a.post_id = ? AND a.status = 'pending'`).get(postId);
  if (appeal) closeAppeal(db, req, appeal, action === 'public' ? 'approved' : 'rejected',
    action === 'public' ? '' : '帖子已被删除，不能恢复公开。', 'moderation');
}

adminPostAppealRouter.post('/:id/handle', (req, res) => {
  const id = positiveId(req.params.id);
  const { decision, note } = validate(reviewSchema, req.body);
  const db = getDb();
  const status = decision === 'approve' ? 'approved' : 'rejected';
  moderationTransaction(db, () => {
    const appeal = db.prepare(`SELECT a.*, p.title, p.deleted_at FROM post_appeals a JOIN posts p ON p.id = a.post_id
      WHERE a.id = ?`).get(id);
    if (!appeal) throw new ApiError(404, 'POST_APPEAL_NOT_FOUND', '帖子申诉不存在。');
    if (appeal.status !== 'pending') throw new ApiError(409, 'APPEAL_HANDLED', '这条申诉已经处理过了。');
    if (decision === 'approve') {
      const result = db.prepare(`UPDATE posts SET visibility = 'public', moderation_note = ''
        WHERE id = ? AND author_id = ? AND visibility = 'private' AND deleted_at IS NULL`)
        .run(appeal.post_id, appeal.author_id);
      if (!result.changes) throw new ApiError(409, 'POST_NOT_RESTORABLE', '帖子已删除或可见状态已变更。');
    }
    closeAppeal(db, req, appeal, status, note, 'appeal');
  });
  res.json({ ok: true, status });
});
