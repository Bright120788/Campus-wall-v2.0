import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { ApiError } from '../errors.js';
import { screenContent } from '../moderation.js';
import {
  createComment,
  deleteOwnComment,
  getCommentRow,
  listComments,
} from '../commentService.js';
import { getAccessiblePost, listPosts, ranking, topTags } from '../postService.js';
import {
  audit,
  rateLimit,
  requireActive,
  requireAuth,
} from '../security.js';
import { attachPostImages, MAX_POST_IMAGES, UPLOAD_ID_PATTERN } from '../uploads.js';
import { avatarSeedFor, excerptMarkdown, normalizeTags, nowIso, pagination } from '../utils.js';
import { commentSchema, postSchema, reportSchema, validate } from '../validation.js';

export const contentRouter = Router();

const voteSchema = z.object({ value: z.union([z.literal(-1), z.literal(0), z.literal(1)]) });
const postWithImagesSchema = postSchema.extend({
  imageIds: z.array(z.string().regex(UPLOAD_ID_PATTERN)).max(MAX_POST_IMAGES).default([]),
});

function numericId(value) {
  const id = Number.parseInt(value, 10);
  if (!Number.isInteger(id) || id < 1) {
    throw new ApiError(404, 'NOT_FOUND', '页面不存在。');
  }
  return id;
}

function authorOf(row) {
  return {
    id: Number(row.author_id),
    nickname: row.author_nickname,
    avatarSeed: row.author_avatar_seed,
    role: row.author_role,
  };
}

contentRouter.get('/feed', requireAuth, (req, res) => {
  const { page, pageSize } = pagination(req.query, { defaultLimit: 10, maxLimit: 30 });
  const sort = req.query.sort === 'hot' ? 'hot' : 'latest';
  const tag = typeof req.query.tag === 'string' ? req.query.tag.trim() : '';
  const data = listPosts({
    viewer: req.auth.user,
    tag,
    page,
    pageSize,
    sort,
  });
  res.json(data);
});

contentRouter.get('/ranking', requireAuth, (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 10, 1), 30);
  res.json({ items: ranking(limit) });
});

contentRouter.get('/tags', requireAuth, (_req, res) => {
  res.json({ items: topTags(24) });
});

contentRouter.get('/posts/:id', requireAuth, (req, res) => {
  const post = getAccessiblePost(numericId(req.params.id), req.auth.user);
  res.json({ post });
});

contentRouter.get('/posts/:id/comments', requireAuth, (req, res) => {
  const postId = numericId(req.params.id);
  const items = listComments(postId, req.auth.user);
  res.json({ items });
});

contentRouter.post(
  '/posts',
  requireAuth,
  requireActive,
  rateLimit({
    windowMs: config.rateLimits.postWindowMs,
    max: config.rateLimits.postMax,
    key: (req) => req.auth?.user?.id || req.ip,
    message: '发帖过于频繁，请稍后再试。',
  }),
  async (req, res) => {
    const data = validate(postWithImagesSchema, req.body);
    const screening = await screenContent({ type: 'post', title: data.title, body: data.body });
    if (screening.decision === 'reject') {
      throw new ApiError(422, 'MODERATION_REJECTED', '这段内容暂时无法发布，请修改后再试。');
    }
    const tags = normalizeTags(data.tags);
    const db = getDb();
    const now = nowIso();
    let postId;
    db.exec('BEGIN');
    try {
      const result = db
        .prepare(
          `INSERT INTO posts
            (author_id, title, body_md, visibility, screening_status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          req.auth.user.id,
          data.title,
          data.body,
          data.visibility,
          screening.status || 'skipped',
          now,
          now,
        );
      postId = Number(result.lastInsertRowid);
      if (data.imageIds.length) attachPostImages(db, postId, req.auth.user.id, data.imageIds);
      for (const tagName of tags) {
        db.prepare('INSERT OR IGNORE INTO tags (name, created_at) VALUES (?, ?)').run(tagName, now);
        const tag = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(tagName);
        db.prepare('INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)').run(
          postId,
          tag.id,
        );
      }
      audit(req, 'post.create', 'post', postId, {
        title: data.title,
        visibility: data.visibility,
        tags,
        excerpt: excerptMarkdown(data.body, 100),
      });
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    const post = getAccessiblePost(postId, req.auth.user);
    res.status(201).json({ post });
  },
);

contentRouter.delete('/posts/:id', requireAuth, (req, res) => {
  const postId = numericId(req.params.id);
  const row = getDb().prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!row || row.deleted_at) {
    throw new ApiError(404, 'POST_NOT_FOUND', '帖子不存在或已被删除。');
  }
  if (Number(row.author_id) !== req.auth.user.id) {
    throw new ApiError(403, 'FORBIDDEN', '只能删除自己发布的帖子。');
  }
  getDb()
    .prepare('UPDATE posts SET deleted_at = ?, deleted_by = ? WHERE id = ?')
    .run(nowIso(), req.auth.user.id, postId);
  audit(req, 'post.delete', 'post', postId, {
    title: row.title,
    excerpt: excerptMarkdown(row.body_md, 100),
  });
  res.json({ ok: true });
});

contentRouter.post(
  '/posts/:id/vote',
  requireAuth,
  requireActive,
  (req, res) => {
    const postId = numericId(req.params.id);
    const { value } = validate(voteSchema, req.body);
    getAccessiblePost(postId, req.auth.user);
    const db = getDb();
    const existing = db
      .prepare('SELECT value FROM votes WHERE user_id = ? AND post_id = ?')
      .get(req.auth.user.id, postId);

    if (value === 0) {
      db.prepare('DELETE FROM votes WHERE user_id = ? AND post_id = ?').run(
        req.auth.user.id,
        postId,
      );
      if (existing) {
        audit(req, 'post.vote_clear', 'post', postId, { previous: existing.value });
      }
    } else {
      db.prepare(
        `INSERT INTO votes (user_id, post_id, value, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, post_id) DO UPDATE SET value = excluded.value,
           created_at = excluded.created_at`,
      ).run(req.auth.user.id, postId, value, nowIso());
      audit(req, value === 1 ? 'post.vote_like' : 'post.vote_dislike', 'post', postId, {
        previous: existing ? existing.value : 0,
      });
    }
    const post = getAccessiblePost(postId, req.auth.user);
    res.json({ stats: post.stats, viewer: post.viewer });
  },
);

contentRouter.post(
  '/posts/:id/bookmark',
  requireAuth,
  requireActive,
  (req, res) => {
    const postId = numericId(req.params.id);
    getAccessiblePost(postId, req.auth.user);
    const db = getDb();
    const existing = db
      .prepare('SELECT 1 FROM bookmarks WHERE user_id = ? AND post_id = ?')
      .get(req.auth.user.id, postId);
    if (existing) {
      db.prepare('DELETE FROM bookmarks WHERE user_id = ? AND post_id = ?').run(
        req.auth.user.id,
        postId,
      );
      audit(req, 'post.unbookmark', 'post', postId);
    } else {
      db.prepare('INSERT INTO bookmarks (user_id, post_id, created_at) VALUES (?, ?, ?)').run(
        req.auth.user.id,
        postId,
        nowIso(),
      );
      audit(req, 'post.bookmark', 'post', postId);
    }
    const post = getAccessiblePost(postId, req.auth.user);
    res.json({ viewer: post.viewer, stats: post.stats });
  },
);

contentRouter.get('/bookmarks', requireAuth, (req, res) => {
  const { page, pageSize } = pagination(req.query, { defaultLimit: 10, maxLimit: 30 });
  const db = getDb();
  const scope = `FROM bookmarks b JOIN posts p ON p.id = b.post_id
    WHERE b.user_id = ? AND p.deleted_at IS NULL
      AND (p.visibility = 'public' OR p.author_id = ? OR ? = 'admin')`;
  const viewer = req.auth.user;
  const args = [viewer.id, viewer.id, viewer.role];
  const total = db.prepare(`SELECT COUNT(*) AS n ${scope}`).get(...args).n;
  const rows = db.prepare(`SELECT b.post_id ${scope} ORDER BY b.created_at DESC LIMIT ? OFFSET ?`)
    .all(...args, pageSize, (page - 1) * pageSize);
  const items = rows
    .map((row) => {
      try {
        return getAccessiblePost(row.post_id, req.auth.user);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  res.json({
    items,
    page,
    pageSize,
    total,
    hasMore: page * pageSize < total,
  });
});

function resolveReportTarget(targetType, targetId, viewer) {
  if (targetType === 'post') {
    const post = getAccessiblePost(targetId, viewer);
    return {
      title: post.title,
      excerpt: post.excerpt,
      authorName: post.author?.nickname || '已注销用户',
    };
  }
  const comment = getCommentRow(targetId);
  if (!comment || comment.deleted_at) {
    throw new ApiError(404, 'COMMENT_NOT_FOUND', '评论不存在或已被删除。');
  }
  const post = getAccessiblePost(comment.post_id, viewer);
  if (
    comment.visibility === 'private' &&
    Number(comment.author_id) !== viewer.id &&
    viewer.role !== 'admin'
  ) {
    throw new ApiError(404, 'COMMENT_NOT_FOUND', '评论不存在或不可见。');
  }
  return {
    title: post.title,
    excerpt: excerptMarkdown(comment.body_md),
    authorName: comment.author_nickname || '已注销用户',
  };
}

function submitReport(req, res, targetType, targetId) {
  const data = validate(reportSchema, req.body);
  const snapshot = resolveReportTarget(targetType, targetId, req.auth.user);
  const db = getDb();
  const duplicate = db
    .prepare(
      `SELECT id FROM reports
        WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = 'pending'
        LIMIT 1`,
    )
    .get(req.auth.user.id, targetType, targetId);
  if (duplicate) {
    throw new ApiError(409, 'DUPLICATE_REPORT', '你已经举报过这条内容，管理员正在处理。');
  }

  let imageRows = [];
  if (data.imageIds.length) {
    const placeholders = data.imageIds.map(() => '?').join(',');
    imageRows = db
      .prepare(
        `SELECT id, original_name FROM uploads
          WHERE id IN (${placeholders}) AND owner_id = ? AND purpose = 'report'`,
      )
      .all(...data.imageIds, req.auth.user.id);
    if (imageRows.length !== data.imageIds.length) {
      throw new ApiError(400, 'INVALID_IMAGES', '举报图片无效，请重新上传。');
    }
  }

  let reportId;
  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `INSERT INTO reports
          (reporter_id, target_type, target_id, reason_type, detail, target_title,
           target_excerpt, target_author_name, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(
        req.auth.user.id,
        targetType,
        targetId,
        data.reasonType,
        data.detail,
        snapshot.title,
        snapshot.excerpt,
        snapshot.authorName,
        nowIso(),
      );
    reportId = Number(result.lastInsertRowid);
    for (const image of imageRows) {
      db.prepare('INSERT INTO report_images (report_id, upload_id) VALUES (?, ?)').run(
        reportId,
        image.id,
      );
    }
    audit(req, 'report.create', targetType, targetId, {
      reportId,
      reasonType: data.reasonType,
      excerpt: data.detail.slice(0, 200),
      images: imageRows.length,
    });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  res.status(201).json({ reportId, status: 'pending' });
}

contentRouter.post(
  '/posts/:id/report',
  requireAuth,
  requireActive,
  rateLimit({
    windowMs: config.rateLimits.reportWindowMs,
    max: config.rateLimits.reportMax,
    key: (req) => req.auth?.user?.id || req.ip,
    message: '举报过于频繁，请稍后再试。',
  }),
  (req, res) => submitReport(req, res, 'post', numericId(req.params.id)),
);

contentRouter.post(
  '/comments/:id/report',
  requireAuth,
  requireActive,
  rateLimit({
    windowMs: config.rateLimits.reportWindowMs,
    max: config.rateLimits.reportMax,
    key: (req) => req.auth?.user?.id || req.ip,
    message: '举报过于频繁，请稍后再试。',
  }),
  (req, res) => submitReport(req, res, 'comment', numericId(req.params.id)),
);

contentRouter.post(
  '/posts/:id/comments',
  requireAuth,
  requireActive,
  rateLimit({
    windowMs: config.rateLimits.commentWindowMs,
    max: config.rateLimits.commentMax,
    key: (req) => req.auth?.user?.id || req.ip,
    message: '评论过于频繁，请稍后再试。',
  }),
  async (req, res) => {
    const postId = numericId(req.params.id);
    const data = validate(commentSchema, req.body);
    const screening = await screenContent({ type: 'comment', body: data.body });
    if (screening.decision === 'reject') {
      throw new ApiError(422, 'MODERATION_REJECTED', '这条评论暂时无法发布，请修改后再试。');
    }
    const comment = createComment({
      postId,
      parentId: data.parentId || null,
      body: data.body,
      viewer: req.auth.user,
    });
    audit(req, 'comment.create', 'comment', comment.id, {
      postId,
      parentId: data.parentId || null,
      excerpt: excerptMarkdown(data.body, 100),
      screening: screening.status,
    });
    res.status(201).json({ comment });
  },
);

contentRouter.delete('/comments/:id', requireAuth, (req, res) => {
  const commentId = numericId(req.params.id);
  const row = deleteOwnComment(commentId, req.auth.user);
  getDb()
    .prepare('UPDATE comments SET deleted_at = ?, deleted_by = ? WHERE id = ?')
    .run(nowIso(), req.auth.user.id, commentId);
  audit(req, 'comment.delete', 'comment', commentId, {
    postId: row.post_id,
    excerpt: excerptMarkdown(row.body_md, 100),
  });
  res.json({ ok: true });
});
