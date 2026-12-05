import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db.js';
import { ApiError } from '../errors.js';
import { hashPassword, verifyPassword } from '../password.js';
import {
  audit,
  destroyUserSessions,
  requireAdmin,
  requireAuth,
} from '../security.js';
import {
  adminAppealSchema,
  adminImportSchema,
  adminModerationSchema,
  adminStudentSchema,
  adminUserUpdateSchema,
  changePasswordSchema,
  validate,
} from '../validation.js';
import {
  csvEscape,
  excerptMarkdown,
  nowIso,
  pagination,
} from '../utils.js';
import { deleteUploadFile, getUpload } from '../uploads.js';
import { adminPostAppealRouter, closeAppealForModeration, moderationTransaction } from './post-appeals.js';
import { purgeMarketAccount } from '../market.js';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireAdmin);
adminRouter.use('/post-appeals', adminPostAppealRouter);

const contentActionSchema = z.object({
  action: z.enum(['delete', 'self_only', 'public', 'none']),
  note: z.string().trim().max(500).optional().default(''),
});

const reportHandleSchema = z.object({
  decision: z.enum(['resolved', 'dismissed']),
  action: z.enum(['delete', 'self_only', 'public', 'none']).default('none'),
  note: z.string().trim().max(500).optional().default(''),
});

function qDate(value, endOfDay = false) {
  if (!value) return null;
  const raw = String(value);
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z` : raw);
  if (Number.isNaN(date.getTime())) {
    throw new ApiError(422, 'INVALID_DATE', '日期格式不正确。');
  }
  return date.toISOString();
}

function pageMeta(page, pageSize, total) {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

adminRouter.get('/overview', (_req, res) => {
  const db = getDb();
  const one = (sql, ...args) => db.prepare(sql).get(...args).n;
  const counts = {
    users: one("SELECT COUNT(*) AS n FROM users WHERE status != 'banned'"),
    bannedUsers: one("SELECT COUNT(*) AS n FROM users WHERE status = 'banned'"),
    students: one('SELECT COUNT(*) AS n FROM students'),
    posts: one('SELECT COUNT(*) AS n FROM posts WHERE deleted_at IS NULL'),
    comments: one('SELECT COUNT(*) AS n FROM comments WHERE deleted_at IS NULL'),
    pendingPostAppeals: one("SELECT COUNT(*) AS n FROM post_appeals WHERE status = 'pending'"),
    pendingReports: one("SELECT COUNT(*) AS n FROM reports WHERE status = 'pending'"),
    pendingAppeals: one("SELECT COUNT(*) AS n FROM appeals WHERE status = 'pending'"),
    todayPosts: one("SELECT COUNT(*) AS n FROM posts WHERE created_at >= date('now', 'start of day')"),
    todayComments: one(
      "SELECT COUNT(*) AS n FROM comments WHERE created_at >= date('now', 'start of day')",
    ),
  };
  const recentReports = db
    .prepare(
      `SELECT r.id, r.target_type, r.target_id, r.reason_type, r.status, r.created_at,
              r.target_title, r.target_excerpt, u.nickname AS reporter
         FROM reports r LEFT JOIN users u ON u.id = r.reporter_id
        ORDER BY r.created_at DESC LIMIT 5`,
    )
    .all();
  const recentLogs = db
    .prepare(
      `SELECT id, actor_nickname, actor_real_name, actor_student_id, action, target_type,
              target_id, created_at
         FROM audit_logs ORDER BY created_at DESC LIMIT 8`,
    )
    .all();
  res.json({ counts, recentReports, recentLogs });
});

adminRouter.get('/students', (req, res) => {
  const { page, pageSize } = pagination(req.query, { defaultLimit: 20, maxLimit: 100 });
  const q = String(req.query.q || '').trim();
  const where = [];
  const args = [];
  if (q) {
    where.push('(s.student_id LIKE ? OR s.name LIKE ? OR u.nickname LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = getDb()
    .prepare(
      `SELECT COUNT(*) AS n FROM students s LEFT JOIN users u ON u.student_id = s.student_id ${clause}`,
    )
    .get(...args).n;
  const items = getDb()
    .prepare(
      `SELECT s.student_id AS studentId, s.name, s.created_at AS createdAt,
              u.id AS userId, u.nickname
         FROM students s LEFT JOIN users u ON u.student_id = s.student_id
         ${clause}
        ORDER BY s.student_id ASC LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, (page - 1) * pageSize);
  res.json({ items, ...pageMeta(page, pageSize, total) });
});

adminRouter.post('/students', (req, res) => {
  const data = validate(adminStudentSchema, req.body);
  const db = getDb();
  const existing = db.prepare('SELECT student_id FROM students WHERE student_id = ?').get(data.studentId);
  if (existing) throw new ApiError(409, 'STUDENT_EXISTS', '该学号已在名单中。');
  db.prepare('INSERT INTO students (student_id, name, created_at) VALUES (?, ?, ?)').run(
    data.studentId,
    data.name,
    nowIso(),
  );
  audit(req, 'admin.student.create', 'student', data.studentId, { name: data.name });
  res.status(201).json({ student: { studentId: data.studentId, name: data.name } });
});

function parseCsvLine(line) {
  const cells = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        value += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      cells.push(value);
      value = '';
    } else {
      value += char;
    }
  }
  cells.push(value);
  return cells;
}

adminRouter.post('/students/import', (req, res) => {
  const data = validate(adminImportSchema, req.body);
  const db = getDb();
  const lines = data.content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const added = [];
  const skipped = [];
  const invalid = [];
  const existing = new Set(db.prepare('SELECT student_id FROM students').all().map((r) => r.student_id));
  const inFile = new Set();
  let headerChecked = false;

  db.exec('BEGIN');
  try {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line) continue;
      const cells = data.format === 'txt'
        ? line.split('\t').length >= 2
          ? line.split('\t')
          : line.split(/,\s*|\s{2,}/)
        : parseCsvLine(line);
      const studentId = String(cells[0] || '').trim();
      const name = String(cells[1] || '').trim();
      if (!headerChecked) {
        headerChecked = true;
        if (/学号|姓名|student\s*id|^id$/i.test(studentId)) continue;
      }
      if (!/^[A-Za-z0-9]{4,20}$/.test(studentId)) {
        if (invalid.length < 30) invalid.push({ line: i + 1, reason: '学号格式不正确' });
        continue;
      }
      if (!name) {
        if (invalid.length < 30) invalid.push({ line: i + 1, reason: '缺少姓名' });
        continue;
      }
      if (existing.has(studentId) || inFile.has(studentId)) {
        skipped.push({ line: i + 1, studentId, reason: '学号已存在' });
        continue;
      }
      db.prepare('INSERT INTO students (student_id, name, created_at) VALUES (?, ?, ?)').run(
        studentId,
        name.slice(0, 40),
        nowIso(),
      );
      existing.add(studentId);
      inFile.add(studentId);
      added.push({ studentId, name });
    }
    audit(req, 'admin.student.import', 'student', null, {
      format: data.format,
      added: added.length,
      skipped: skipped.length,
      invalid: invalid.length,
    });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  res.json({
    added: added.length,
    skipped: skipped.length,
    invalid,
    skippedRows: skipped.slice(0, 50),
  });
});

adminRouter.delete('/students/:studentId', (req, res) => {
  const studentId = String(req.params.studentId || '').trim();
  const db = getDb();
  const student = db.prepare('SELECT * FROM students WHERE student_id = ?').get(studentId);
  if (!student) throw new ApiError(404, 'STUDENT_NOT_FOUND', '名单中没有这个学号。');
  const user = db.prepare('SELECT id FROM users WHERE student_id = ?').get(studentId);
  if (user) {
    throw new ApiError(409, 'STUDENT_CLAIMED', '该学号已被注册，不能从名单中删除。');
  }
  db.prepare('DELETE FROM students WHERE student_id = ?').run(studentId);
  audit(req, 'admin.student.delete', 'student', studentId, { name: student.name });
  res.json({ ok: true });
});

adminRouter.get('/content', (req, res) => {
  const { page, pageSize } = pagination(req.query, { defaultLimit: 15, maxLimit: 50 });
  const type = req.query.type === 'comment' ? 'comment' : 'post';
  const q = String(req.query.q || '').trim();
  const status = ['visible', 'private', 'deleted'].includes(req.query.status)
    ? req.query.status
    : 'all';
  const db = getDb();
  const where = [];
  const args = [];

  if (type === 'post') {
    if (status === 'visible') where.push("p.deleted_at IS NULL AND p.visibility = 'public'");
    if (status === 'private') where.push("p.deleted_at IS NULL AND p.visibility = 'private'");
    if (status === 'deleted') where.push('p.deleted_at IS NOT NULL');
    if (q) {
      where.push('(p.title LIKE ? OR p.body_md LIKE ? OR u.nickname LIKE ?)');
      args.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db
      .prepare(
        `SELECT COUNT(*) AS n FROM posts p LEFT JOIN users u ON u.id = p.author_id ${clause}`,
      )
      .get(...args).n;
    const rows = db
      .prepare(
        `SELECT p.id, p.title, p.body_md, p.visibility, p.moderation_note AS moderationNote,
                p.screening_status AS screeningStatus, p.deleted_at AS deletedAt,
                p.created_at AS createdAt, p.updated_at AS updatedAt,
                u.id AS authorId, u.nickname, u.avatar_seed AS avatarSeed,
                (SELECT COUNT(*) FROM votes v WHERE v.post_id = p.id AND v.value = 1) AS likes,
                (SELECT COUNT(*) FROM votes v WHERE v.post_id = p.id AND v.value = -1) AS downvotes,
                (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND c.deleted_at IS NULL) AS comments,
                (SELECT COUNT(*) FROM reports r WHERE r.target_type = 'post' AND r.target_id = p.id AND r.status = 'pending') AS pendingReports
           FROM posts p LEFT JOIN users u ON u.id = p.author_id
           ${clause}
          ORDER BY p.created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(...args, pageSize, (page - 1) * pageSize)
      .map((row) => ({
        id: row.id,
        type: 'post',
        title: row.title,
        body: row.body_md,
        excerpt: excerptMarkdown(row.body_md, 180),
        visibility: row.visibility,
        moderationNote: row.moderationNote,
        screeningStatus: row.screeningStatus,
        isDeleted: Boolean(row.deletedAt),
        deletedAt: row.deletedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        author: row.authorId
          ? { id: row.authorId, nickname: row.nickname, avatarSeed: row.avatarSeed }
          : null,
        stats: {
          likes: row.likes,
          downvotes: row.downvotes,
          comments: row.comments,
          pendingReports: row.pendingReports,
        },
      }));
    return res.json({ items: rows, ...pageMeta(page, pageSize, total) });
  }

  if (status === 'visible') where.push("c.deleted_at IS NULL AND c.visibility = 'public'");
  if (status === 'private') where.push("c.deleted_at IS NULL AND c.visibility = 'private'");
  if (status === 'deleted') where.push('c.deleted_at IS NOT NULL');
  if (q) {
    where.push('(c.body_md LIKE ? OR p.title LIKE ? OR u.nickname LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db
    .prepare(
      `SELECT COUNT(*) AS n FROM comments c
         JOIN posts p ON p.id = c.post_id LEFT JOIN users u ON u.id = c.author_id ${clause}`,
    )
    .get(...args).n;
  const rows = db
    .prepare(
      `SELECT c.id, c.post_id AS postId, c.parent_id AS parentId, c.body_md,
              c.visibility, c.moderation_note AS moderationNote, c.deleted_at AS deletedAt,
              c.created_at AS createdAt, p.title AS postTitle,
              u.id AS authorId, u.nickname, u.avatar_seed AS avatarSeed,
              (SELECT COUNT(*) FROM reports r WHERE r.target_type = 'comment' AND r.target_id = c.id AND r.status = 'pending') AS pendingReports
         FROM comments c JOIN posts p ON p.id = c.post_id
         LEFT JOIN users u ON u.id = c.author_id
         ${clause}
        ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, (page - 1) * pageSize)
    .map((row) => ({
      id: row.id,
      type: 'comment',
      postId: row.postId,
      parentId: row.parentId,
      postTitle: row.postTitle,
      body: row.body_md,
      excerpt: excerptMarkdown(row.body_md, 180),
      visibility: row.visibility,
      moderationNote: row.moderationNote,
      isDeleted: Boolean(row.deletedAt),
      deletedAt: row.deletedAt,
      createdAt: row.createdAt,
      author: row.authorId
        ? { id: row.authorId, nickname: row.nickname, avatarSeed: row.avatarSeed }
        : null,
      stats: { pendingReports: row.pendingReports },
    }));
  return res.json({ items: rows, ...pageMeta(page, pageSize, total) });
});

adminRouter.get('/content/:type/:id', (req, res) => {
  const type = req.params.type === 'comment' ? 'comment' : req.params.type === 'post' ? 'post' : null;
  const id = Number.parseInt(req.params.id, 10);
  if (!type || !Number.isInteger(id) || id < 1) throw new ApiError(404, 'NOT_FOUND', '内容不存在。');
  const db = getDb();
  if (type === 'post') {
    const row = db
      .prepare(
        `SELECT p.*, u.nickname, u.avatar_seed AS avatarSeed
           FROM posts p LEFT JOIN users u ON u.id = p.author_id WHERE p.id = ?`,
      )
      .get(id);
    if (!row) throw new ApiError(404, 'POST_NOT_FOUND', '帖子不存在。');
    const reports = db
      .prepare(
        `SELECT id, reason_type AS reasonType, detail, status, created_at AS createdAt
           FROM reports WHERE target_type = 'post' AND target_id = ? ORDER BY created_at DESC`,
      )
      .all(id);
    return res.json({
      content: {
        id: Number(row.id),
        type: 'post',
        title: row.title,
        body: row.body_md,
        visibility: row.visibility,
        moderationNote: row.moderation_note,
        screeningStatus: row.screening_status,
        isDeleted: Boolean(row.deleted_at),
        deletedAt: row.deleted_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        author: row.author_id
          ? { id: Number(row.author_id), nickname: row.nickname, avatarSeed: row.avatarSeed }
          : null,
      },
      reports,
    });
  }
  const row = db
    .prepare(
      `SELECT c.*, p.title AS postTitle, u.nickname, u.avatar_seed AS avatarSeed
         FROM comments c JOIN posts p ON p.id = c.post_id
         LEFT JOIN users u ON u.id = c.author_id WHERE c.id = ?`,
    )
    .get(id);
  if (!row) throw new ApiError(404, 'COMMENT_NOT_FOUND', '评论不存在。');
  const reports = db
    .prepare(
      `SELECT id, reason_type AS reasonType, detail, status, created_at AS createdAt
         FROM reports WHERE target_type = 'comment' AND target_id = ? ORDER BY created_at DESC`,
    )
    .all(id);
  res.json({
    content: {
      id: Number(row.id),
      type: 'comment',
      postId: Number(row.post_id),
      postTitle: row.postTitle,
      parentId: row.parent_id ? Number(row.parent_id) : null,
      body: row.body_md,
      visibility: row.visibility,
      moderationNote: row.moderation_note,
      isDeleted: Boolean(row.deleted_at),
      deletedAt: row.deleted_at,
      createdAt: row.created_at,
      author: row.author_id
        ? { id: Number(row.author_id), nickname: row.nickname, avatarSeed: row.avatarSeed }
        : null,
    },
    reports,
  });
});

function applyModeration(req, type, id, action, note) {
  const db = getDb();
  const table = type === 'post' ? 'posts' : 'comments';
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', type === 'post' ? '帖子不存在。' : '评论不存在。');
  const now = nowIso();
  if (action === 'delete') {
    db.prepare(
      `UPDATE ${table} SET deleted_at = COALESCE(deleted_at, ?), deleted_by = ?, moderation_note = ? WHERE id = ?`,
    ).run(now, req.auth.user.id, note || row.moderation_note || '', id);
  } else if (action === 'public') {
    if (row.deleted_at) throw new ApiError(409, 'CONTENT_DELETED', '已删除的内容不能恢复公开。');
    db.prepare(`UPDATE ${table} SET visibility = 'public', moderation_note = ? WHERE id = ?`).run(note, id);
  } else if (action === 'self_only') {
    db.prepare(`UPDATE ${table} SET visibility = 'private', moderation_note = ? WHERE id = ?`).run(
      note || row.moderation_note || '',
      id,
    );
  } else {
    db.prepare(`UPDATE ${table} SET moderation_note = ? WHERE id = ?`).run(
      note || row.moderation_note || '',
      id,
    );
  }
  const suffix = action === 'none' ? 'note' : action;
  audit(req, `admin.${type}.${suffix}`, type, id, {
    note,
    previousVisibility: row.visibility,
    previousDeleted: Boolean(row.deleted_at),
  });
  if (type === 'post') closeAppealForModeration(db, req, id, action);
  return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
}

adminRouter.post('/content/:type/:id/moderate', (req, res) => {
  const type = req.params.type;
  if (!['post', 'comment'].includes(type)) throw new ApiError(404, 'NOT_FOUND', '内容不存在。');
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) throw new ApiError(404, 'NOT_FOUND', '内容不存在。');
  const data = validate(contentActionSchema, req.body);
  const row = moderationTransaction(getDb(), () => applyModeration(req, type, id, data.action, data.note));
  res.json({
    ok: true,
    content: {
      id,
      type,
      visibility: row.visibility,
      isDeleted: Boolean(row.deleted_at),
      moderationNote: row.moderation_note,
    },
  });
});

function reportTargetState(type, id) {
  const db = getDb();
  if (type === 'post') {
    const row = db.prepare('SELECT title, visibility, deleted_at FROM posts WHERE id = ?').get(id);
    return row
      ? { exists: true, title: row.title, visibility: row.visibility, isDeleted: Boolean(row.deleted_at) }
      : { exists: false };
  }
  const row = db
    .prepare(
      `SELECT c.body_md, c.visibility, c.deleted_at, p.title
         FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?`,
    )
    .get(id);
  return row
    ? {
        exists: true,
        title: row.title,
        excerpt: excerptMarkdown(row.body_md),
        visibility: row.visibility,
        isDeleted: Boolean(row.deleted_at),
      }
    : { exists: false };
}

adminRouter.get('/reports', (req, res) => {
  const { page, pageSize } = pagination(req.query, { defaultLimit: 15, maxLimit: 50 });
  const status = ['pending', 'resolved', 'dismissed', 'all'].includes(req.query.status)
    ? req.query.status
    : 'pending';
  const db = getDb();
  const where = status === 'all' ? '' : 'WHERE r.status = ?';
  const args = status === 'all' ? [] : [status];
  const total = db.prepare(`SELECT COUNT(*) AS n FROM reports r ${where}`).get(...args).n;
  const rows = db
    .prepare(
      `SELECT r.*, reporter.nickname AS reporterNickname, handler.nickname AS handlerNickname
         FROM reports r
         LEFT JOIN users reporter ON reporter.id = r.reporter_id
         LEFT JOIN users handler ON handler.id = r.handled_by
         ${where}
        ORDER BY r.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, (page - 1) * pageSize);
  const items = rows.map((row) => {
    const images = db
      .prepare(
        `SELECT u.id FROM report_images ri JOIN uploads u ON u.id = ri.upload_id WHERE ri.report_id = ?`,
      )
      .all(row.id);
    return {
      id: row.id,
      targetType: row.target_type,
      targetId: row.target_id,
      reasonType: row.reason_type,
      detail: row.detail,
      targetTitle: row.target_title,
      targetExcerpt: row.target_excerpt,
      targetAuthorName: row.target_author_name,
      status: row.status,
      reporterNickname: row.reporterNickname || '已注销用户',
      handledBy: row.handlerNickname || null,
      handledAt: row.handled_at,
      resolutionNote: row.resolution_note,
      createdAt: row.created_at,
      images: images.map((image) => ({ id: image.id, url: `/api/files/${image.id}` })),
      targetState: reportTargetState(row.target_type, row.target_id),
    };
  });
  res.json({ items, ...pageMeta(page, pageSize, total) });
});

adminRouter.post('/reports/:id/handle', (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) throw new ApiError(404, 'REPORT_NOT_FOUND', '举报不存在。');
  const data = validate(reportHandleSchema, req.body);
  const db = getDb();
  moderationTransaction(db, () => {
    const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
    if (!report) throw new ApiError(404, 'REPORT_NOT_FOUND', '举报不存在。');
    if (report.status !== 'pending') {
      throw new ApiError(409, 'REPORT_HANDLED', '这条举报已经处理过了。');
    }
    if (data.decision === 'resolved') {
      applyModeration(req, report.target_type, report.target_id, data.action, data.note);
    }
    db.prepare(
      `UPDATE reports SET status = ?, handled_by = ?, handled_at = ?, resolution_note = ? WHERE id = ?`,
    ).run(
      data.decision,
      req.auth.user.id,
      nowIso(),
      data.note || '',
      id,
    );
    audit(req, data.decision === 'resolved' ? 'report.resolve' : 'report.dismiss', report.target_type, report.target_id, {
      reportId: id,
      action: data.action,
      note: data.note,
    });
  });
  res.json({ ok: true, status: data.decision });
});

adminRouter.get('/users', (req, res) => {
  const { page, pageSize } = pagination(req.query, { defaultLimit: 20, maxLimit: 100 });
  const q = String(req.query.q || '').trim();
  const status = ['active', 'muted', 'banned'].includes(req.query.status) ? req.query.status : '';
  const role = ['user', 'admin'].includes(req.query.role) ? req.query.role : '';
  const where = [];
  const args = [];
  if (q) {
    where.push('(u.nickname LIKE ? OR u.real_name LIKE ? OR u.student_id LIKE ? OR u.email LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status) {
    where.push('u.status = ?');
    args.push(status);
  }
  if (role) {
    where.push('u.role = ?');
    args.push(role);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) AS n FROM users u ${clause}`).get(...args).n;
  const items = db
    .prepare(
      `SELECT u.id, u.nickname, u.real_name AS realName, u.student_id AS studentId,
              u.email, u.email_verified AS emailVerified, u.role, u.status,
              u.avatar_seed AS avatarSeed, u.created_at AS createdAt, u.last_login_at AS lastLoginAt,
              (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id AND p.deleted_at IS NULL) AS postCount,
              (SELECT COUNT(*) FROM comments c WHERE c.author_id = u.id AND c.deleted_at IS NULL) AS commentCount
         FROM users u ${clause}
        ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, (page - 1) * pageSize)
    .map((row) => ({ ...row, emailVerified: Boolean(row.emailVerified), isSelf: row.id === req.auth.user.id }));
  res.json({ items, ...pageMeta(page, pageSize, total) });
});

adminRouter.patch('/users/:id', (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) throw new ApiError(404, 'USER_NOT_FOUND', '用户不存在。');
  if (id === req.auth.user.id) {
    throw new ApiError(400, 'CANNOT_MODIFY_SELF', '不能在这里修改自己的角色或状态。');
  }
  const data = validate(adminUserUpdateSchema, req.body);
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) throw new ApiError(404, 'USER_NOT_FOUND', '用户不存在。');
  if (data.status !== undefined) {
    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(data.status, id);
    if (data.status === 'banned') destroyUserSessions(id);
    const suffix =
      data.status === 'active'
        ? user.status === 'banned'
          ? 'unban'
          : 'unmute'
        : data.status === 'muted'
          ? 'mute'
          : 'ban';
    audit(req, `admin.user.${suffix}`, 'user', id, {
      nickname: user.nickname,
      realName: user.real_name,
      studentId: user.student_id,
      previous: user.status,
      next: data.status,
    });
  }
  if (data.role !== undefined) {
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(data.role, id);
    audit(req, data.role === 'admin' ? 'admin.user.promote' : 'admin.user.demote', 'user', id, {
      nickname: user.nickname,
      realName: user.real_name,
      studentId: user.student_id,
      previous: user.role,
      next: data.role,
    });
  }
  res.json({ ok: true });
});

adminRouter.get('/appeals', (req, res) => {
  const { page, pageSize } = pagination(req.query, { defaultLimit: 15, maxLimit: 50 });
  const status = ['pending', 'approved', 'rejected', 'all'].includes(req.query.status)
    ? req.query.status
    : 'pending';
  const db = getDb();
  const where = status === 'all' ? '' : 'WHERE a.status = ?';
  const args = status === 'all' ? [] : [status];
  const total = db.prepare(`SELECT COUNT(*) AS n FROM appeals a ${where}`).get(...args).n;
  const items = db
    .prepare(
      `SELECT a.*, u.id AS currentUserId, u.nickname AS currentNickname
         FROM appeals a LEFT JOIN users u ON u.id = a.claimed_user_id AND u.student_id = a.student_id
        ${where} ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, (page - 1) * pageSize)
    .map((row) => ({
      id: row.id,
      studentId: row.student_id,
      realName: row.real_name,
      note: row.note,
      status: row.status,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at,
      reviewNote: row.review_note,
      cardUrl: `/api/files/${row.card_upload_id}`,
      currentAccount: row.currentUserId
        ? { id: row.currentUserId, nickname: row.currentNickname }
        : null,
    }));
  res.json({ items, ...pageMeta(page, pageSize, total) });
});

adminRouter.post('/appeals/:id/handle', async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) throw new ApiError(404, 'APPEAL_NOT_FOUND', '申诉不存在。');
  const data = validate(adminAppealSchema, req.body);
  const db = getDb();
  const appeal = db.prepare('SELECT * FROM appeals WHERE id = ?').get(id);
  if (!appeal) throw new ApiError(404, 'APPEAL_NOT_FOUND', '申诉不存在。');
  if (appeal.status !== 'pending') throw new ApiError(409, 'APPEAL_HANDLED', '这条申诉已经处理过了。');

  if (data.decision === 'reject') {
    db.prepare(
      `UPDATE appeals SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ?`,
    ).run(req.auth.user.id, nowIso(), data.note || '', id);
    audit(req, 'appeal.reject', 'appeal', id, {
      studentId: appeal.student_id,
      realName: appeal.real_name,
      note: data.note,
    });
    return res.json({ ok: true, status: 'rejected' });
  }

  const user = db.prepare("SELECT * FROM users WHERE id = ? AND student_id = ? AND role = 'user'")
    .get(appeal.claimed_user_id, appeal.student_id);
  if (!user) {
    throw new ApiError(409, 'NO_CLAIMED_ACCOUNT', '该学号当前没有注册账号，可能已经被处理。');
  }
  if (user.id === req.auth.user.id) {
    throw new ApiError(400, 'CANNOT_DELETE_SELF', '不能通过申诉删除当前登录的管理员账号。');
  }
  const counts = {
    posts: db.prepare('SELECT COUNT(*) AS n FROM posts WHERE author_id = ?').get(user.id).n,
    comments: db.prepare('SELECT COUNT(*) AS n FROM comments WHERE author_id = ?').get(user.id).n,
    votes: db.prepare('SELECT COUNT(*) AS n FROM votes WHERE user_id = ?').get(user.id).n,
    bookmarks: db.prepare('SELECT COUNT(*) AS n FROM bookmarks WHERE user_id = ?').get(user.id).n,
    reports: db.prepare('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ?').get(user.id).n,
  };
  const retainedCardUploads = new Set(
    db
      .prepare(
        'SELECT card_upload_id AS id FROM appeals WHERE card_upload_id IN (SELECT id FROM uploads WHERE owner_id = ?)',
      )
      .all(user.id)
      .map((row) => row.id),
  );
  const uploads = db
    .prepare('SELECT * FROM uploads WHERE owner_id = ?')
    .all(user.id)
    .filter((upload) => !retainedCardUploads.has(upload.id));

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM registration_drafts WHERE student_id = ?').run(user.student_id);
    db.prepare('DELETE FROM reports WHERE reporter_id = ?').run(user.id);
    db.prepare('DELETE FROM posts WHERE author_id = ?').run(user.id);
    db.prepare('DELETE FROM comments WHERE author_id = ?').run(user.id);
    db.prepare('DELETE FROM votes WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM bookmarks WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    purgeMarketAccount(db, user.id);
    // 保留仍被申诉引用的校园卡照片，避免删除账号时破坏申诉证据的外键。
    db.prepare(
      'DELETE FROM uploads WHERE owner_id = ? AND id NOT IN (SELECT card_upload_id FROM appeals)',
    ).run(user.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    db.prepare(
      `UPDATE appeals SET status = 'approved', reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ?`,
    ).run(req.auth.user.id, nowIso(), data.note || '', id);
    audit(req, 'appeal.approve', 'appeal', id, {
      studentId: appeal.student_id,
      realName: appeal.real_name,
      deletedUser: {
        id: user.id,
        nickname: user.nickname,
        realName: user.real_name,
        studentId: user.student_id,
      },
      counts,
      note: data.note,
    });
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  for (const upload of uploads) {
    await deleteUploadFile(upload);
  }
  res.json({ ok: true, status: 'approved', deleted: counts });
});

function auditFilters(query) {
  const q = String(query.q || '').trim();
  const action = String(query.action || '').trim();
  const from = qDate(query.from);
  const to = qDate(query.to, true);
  if (from && to && from > to) throw new ApiError(422, 'INVALID_DATE_RANGE', '开始时间不能晚于结束时间。');
  const where = [];
  const args = [];
  if (q) {
    where.push('(actor_nickname LIKE ? OR actor_real_name LIKE ? OR actor_student_id LIKE ? OR detail LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const nickname = String(query.nickname || '').trim();
  const realName = String(query.realName || '').trim();
  const studentId = String(query.studentId || '').trim();
  if (nickname) { where.push('instr(actor_nickname, ?) > 0'); args.push(nickname); }
  if (realName) { where.push('instr(actor_real_name, ?) > 0'); args.push(realName); }
  if (studentId) { where.push('actor_student_id = ?'); args.push(studentId); }
  if (action) { where.push('action = ?'); args.push(action); }
  if (from) { where.push('created_at >= ?'); args.push(from); }
  if (to) { where.push('created_at <= ?'); args.push(to); }
  return { clause: where.length ? `WHERE ${where.join(' AND ')}` : '', args };
}

adminRouter.get('/logs', (req, res) => {
  const { page, pageSize } = pagination(req.query, { defaultLimit: 30, maxLimit: 100 });
  const { clause, args } = auditFilters(req.query);
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) AS n FROM audit_logs ${clause}`).get(...args).n;
  const items = db
    .prepare(
      `SELECT id, actor_user_id AS actorUserId, actor_nickname AS actorNickname,
              actor_real_name AS actorRealName, actor_student_id AS actorStudentId,
              action, target_type AS targetType, target_id AS targetId, detail,
              ip, user_agent AS userAgent, created_at AS createdAt
         FROM audit_logs ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, (page - 1) * pageSize)
    .map((row) => {
      let detail = null;
      try {
        detail = row.detail ? JSON.parse(row.detail) : null;
      } catch {
        detail = row.detail;
      }
      return { ...row, detail };
    });
  res.json({ items, ...pageMeta(page, pageSize, total) });
});

adminRouter.get('/logs/actions', (_req, res) => {
  const items = getDb()
    .prepare('SELECT action, COUNT(*) AS count FROM audit_logs GROUP BY action ORDER BY action')
    .all();
  res.json({ items });
});

adminRouter.get('/logs/export', (req, res) => {
  const { clause, args } = auditFilters(req.query);
  const rows = getDb()
    .prepare(`SELECT * FROM audit_logs ${clause} ORDER BY created_at DESC, id DESC LIMIT 10000`)
    .all(...args);
  const header = ['时间', '昵称', '真名', '学号', '操作', '对象类型', '对象ID', '详情', 'IP'];
  const lines = [header.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.created_at,
        row.actor_nickname,
        row.actor_real_name,
        row.actor_student_id,
        row.action,
        row.target_type || '',
        row.target_id || '',
        row.detail || '',
        row.ip || '',
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="campus-wall-logs.csv"');
  res.send(`\uFEFF${lines.join('\r\n')}`);
});

adminRouter.post('/password', async (req, res) => {
  const data = validate(changePasswordSchema, req.body);
  const db = getDb();
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.auth.user.id);
  if (!(await verifyPassword(data.currentPassword, row.password_hash))) {
    throw new ApiError(400, 'WRONG_PASSWORD', '当前密码不正确。');
  }
  const newHash = await hashPassword(data.newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.auth.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
    req.auth.user.id,
    req.auth.session.tokenHash,
  );
  audit(req, 'admin.password.change', 'user', req.auth.user.id);
  res.json({ ok: true });
});
