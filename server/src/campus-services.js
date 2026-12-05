import { Router } from 'express';
import { z } from 'zod';
import { config } from './config.js';
import { getDb } from './db.js';
import { assert } from './errors.js';
import { screenContent } from './moderation.js';
import { audit, rateLimit, requireActive, requireAuth } from './security.js';
import { nowIso, pagination } from './utils.js';
import { validate } from './validation.js';
import { UPLOAD_ID_PATTERN } from './uploads.js';
import {
  attachCampusLostImages, CAMPUS_LOST_IMAGE_PURPOSE, entryVisibilityJoins, entryVisible, MAX_CAMPUS_LOST_IMAGES,
} from './campus-service-images.js';

const lossKinds = { lost: '寻物', found: '捡到物品' };
const lossCategories = {
  stationery: '文具 / 书本', electronics: '数码用品', clothing: '衣物 / 配饰', bag: '书包 / 袋子',
  card: '卡证', keys: '钥匙', bottle: '水杯 / 雨伞', sports: '运动用品', other: '其他物品',
};
const areas = {
  teaching: '教学区', library: '图书馆区域', dining: '食堂区域', sports: '运动区',
  common: '公共活动区', other: '其他校内区域', unknown: '不确定',
};
const timeSlots = { morning: '上午', afternoon: '下午', evening: '晚上', unknown: '时段不确定' };
const helpCategories = { resources: '求资料', borrow: '借物', teammates: '找队友' };
const boardOptions = {
  'lost-found': { categories: lossCategories, kinds: lossKinds, areas, timeSlots },
  help: { categories: helpCategories },
};
const enumKeys = (labels) => z.enum(Object.keys(labels), { error: '请选择有效的选项' });
const lossInput = z.strictObject({
  kind: enumKeys(lossKinds), category: enumKeys(lossCategories), area: enumKeys(areas),
  eventDate: z.iso.date({ error: '请选择有效日期' }), timeSlot: enumKeys(timeSlots),
  syncToFeed: z.boolean().default(false),
  imageIds: z.array(z.string().regex(UPLOAD_ID_PATTERN)).max(MAX_CAMPUS_LOST_IMAGES).default([]),
}).refine(({ kind, imageIds }) => kind === 'lost' || imageIds.length === 0,
  { path: ['imageIds'], message: '只有寻物信息可以附图片。' });
const helpInput = z.strictObject({
  category: enumKeys(helpCategories), title: z.string().trim().min(2, '标题至少需要 2 个字符').max(80),
  body: z.string().trim().min(1, '请填写请求详情').max(5000), syncToFeed: z.boolean().default(false),
});
const statusInput = z.strictObject({ status: z.enum(['open', 'resolved']) });
const entrySelect = `SELECT e.*, u.nickname, p.id AS visible_feed_post_id,
  CASE WHEN e.board = 'lost-found' AND e.loss_kind = 'lost' THEN (
    SELECT json_group_array(up.id ORDER BY ci.position) FROM campus_service_images ci
    JOIN uploads up ON up.id = ci.upload_id
    WHERE ci.entry_id = e.id AND up.owner_id = e.author_id AND up.purpose = '${CAMPUS_LOST_IMAGE_PURPOSE}'
  ) END AS image_ids
  FROM campus_service_entries e ${entryVisibilityJoins}`;

export function initCampusServices(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS campus_service_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      board TEXT NOT NULL CHECK (board IN ('lost-found', 'help')),
      author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      title TEXT, body_md TEXT,
      loss_kind TEXT, area TEXT, event_date TEXT, time_slot TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
      feed_post_id INTEGER UNIQUE REFERENCES posts(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      deleted_at TEXT,
      CHECK ((board = 'lost-found' AND title IS NULL AND body_md IS NULL AND loss_kind IS NOT NULL
        AND area IS NOT NULL AND event_date IS NOT NULL AND time_slot IS NOT NULL)
        OR (board = 'help' AND title IS NOT NULL AND body_md IS NOT NULL AND loss_kind IS NULL
        AND area IS NULL AND event_date IS NULL AND time_slot IS NULL))
    );
    CREATE INDEX IF NOT EXISTS idx_campus_entries_board_status
      ON campus_service_entries (board, status, id DESC) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_campus_entries_board
      ON campus_service_entries (board, id DESC) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS campus_service_images (
      entry_id INTEGER NOT NULL REFERENCES campus_service_entries(id) ON DELETE CASCADE,
      upload_id TEXT PRIMARY KEY NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position >= 0 AND position < ${MAX_CAMPUS_LOST_IMAGES}),
      UNIQUE (entry_id, position)
    );
  `);
}

function atomic(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function boardOf(req) {
  const { board } = req.params;
  assert(Object.hasOwn(boardOptions, board), 404, 'BOARD_NOT_FOUND', '此校园服务板块不存在。');
  return board;
}

function entryOf(db, board, rawId) {
  const id = Number(rawId);
  assert(/^[1-9]\d*$/u.test(rawId) && Number.isSafeInteger(id), 404, 'ENTRY_NOT_FOUND', '这条信息不存在或已撤下。');
  const row = db.prepare(`${entrySelect} WHERE e.board = ? AND e.id = ? AND ${entryVisible}`).get(board, id);
  assert(row, 404, 'ENTRY_NOT_FOUND', '这条信息不存在或已撤下。');
  return row;
}

function titleForLoss(kind, category) {
  return `${lossKinds[kind]} · ${lossCategories[category]}`;
}

function serialize(row, viewer) {
  const loss = row.board === 'lost-found';
  return {
    id: row.id, category: row.category, status: row.status,
    title: loss ? titleForLoss(row.loss_kind, row.category) : row.title,
    ...(loss ? { kind: row.loss_kind, area: row.area, eventDate: row.event_date, timeSlot: row.time_slot }
      : { body: row.body_md }),
    ...(row.image_ids != null && { imageIds: JSON.parse(row.image_ids) }),
    author: { id: row.author_id, nickname: row.nickname },
    isOwner: row.author_id === viewer.id,
    feedPostId: row.visible_feed_post_id,
    createdAt: row.created_at, resolvedAt: row.resolved_at,
  };
}

function feedContent(board, data, id) {
  const source = `请到[原板块查看最新状态或联系发布者](/${board}?entry=${id})。`;
  if (board === 'lost-found') {
    return { title: `【失物招领】${titleForLoss(data.kind, data.category)}`,
      body: `日期：${data.eventDate}（${timeSlots[data.timeSlot]}）\n\n区域：${areas[data.area]}\n\n${source} 请勿在评论区公开辨认细节。` };
  }
  return { title: `【${helpCategories[data.category]}】${data.title}`, body: `${source}\n\n---\n\n${data.body}` };
}

export const campusServicesRouter = Router();
campusServicesRouter.use(requireAuth);

campusServicesRouter.get('/:board', (req, res) => {
  const board = boardOf(req);
  const options = boardOptions[board];
  const { category, status } = req.query;
  assert(category === undefined || (typeof category === 'string' && Object.hasOwn(options.categories, category)),
    422, 'INVALID_CATEGORY', '请选择有效的分类。');
  assert(status === undefined || status === 'open' || status === 'resolved', 422, 'INVALID_STATUS', '请选择有效的状态。');
  const { page, pageSize, offset } = pagination(req.query, { defaultLimit: 12, maxLimit: 30 });
  const filters = ['e.board = ?', entryVisible];
  const params = [board];
  if (category) { filters.push('e.category = ?'); params.push(category); }
  if (status) { filters.push('e.status = ?'); params.push(status); }
  const rows = getDb().prepare(`${entrySelect} WHERE ${filters.join(' AND ')} ORDER BY e.id DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize + 1, offset);
  res.json({ items: rows.slice(0, pageSize).map((row) => serialize(row, req.auth.user)),
    page, hasMore: rows.length > pageSize, options });
});

campusServicesRouter.get('/:board/:id', (req, res) => {
  const board = boardOf(req);
  res.json({ item: serialize(entryOf(getDb(), board, req.params.id), req.auth.user), options: boardOptions[board] });
});

campusServicesRouter.post('/:board', requireActive, rateLimit({
  windowMs: config.rateLimits.postWindowMs, max: config.rateLimits.postMax,
  key: (req) => req.auth.user.id, message: '发布过于频繁，请稍后再试。',
}), async (req, res) => {
  const board = boardOf(req);
  const loss = board === 'lost-found';
  const data = validate(loss ? lossInput : helpInput, req.body);
  if (loss) {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' }).format(new Date());
    assert(data.eventDate <= today, 422, 'INVALID_DATE', '日期不能晚于北京时间的今天。');
  }
  const screening = loss ? null : await screenContent({ type: 'post', title: data.title, body: data.body });
  assert(screening?.decision !== 'reject', 422, 'MODERATION_REJECTED', '这段内容暂时无法发布，请修改后再试。');
  const db = getDb();
  const viewer = req.auth.user;
  const item = atomic(db, () => {
    assert(db.prepare('SELECT status FROM users WHERE id = ?').get(viewer.id)?.status === 'active',
      403, 'INACTIVE_ACCOUNT', '该账号当前无法发布。');
    const now = nowIso();
    const id = Number(db.prepare(`INSERT INTO campus_service_entries
      (board, author_id, category, title, body_md, loss_kind, area, event_date, time_slot, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(board, viewer.id, data.category, data.title ?? null,
      data.body ?? null, data.kind ?? null, data.area ?? null, data.eventDate ?? null, data.timeSlot ?? null, now).lastInsertRowid);
    if (data.imageIds?.length) attachCampusLostImages(db, id, data.imageIds);
    let feedPostId = null;
    if (data.syncToFeed) {
      const { title, body } = feedContent(board, data, id);
      feedPostId = Number(db.prepare(`INSERT INTO posts
        (author_id, title, body_md, visibility, screening_status, created_at, updated_at)
        VALUES (?, ?, ?, 'public', ?, ?, ?)`).run(viewer.id, title, body, screening?.status || 'skipped', now, now).lastInsertRowid);
      db.prepare('UPDATE campus_service_entries SET feed_post_id = ? WHERE id = ?').run(feedPostId, id);
      audit(req, 'post.create', 'post', feedPostId, { source: board, sourceId: id });
    }
    audit(req, 'campus_service.create', 'campus_service', id, { board, feedPostId });
    return serialize(entryOf(db, board, String(id)), viewer);
  });
  res.status(201).json({ item });
});

campusServicesRouter.patch('/:board/:id/status', (req, res) => {
  const board = boardOf(req);
  const { status } = validate(statusInput, req.body);
  const viewer = req.auth.user;
  const db = getDb();
  const item = atomic(db, () => {
    const row = entryOf(db, board, req.params.id);
    assert(row.author_id === viewer.id, 403, 'FORBIDDEN', '只能处理自己发布的信息。');
    assert(status !== 'open' || viewer.status === 'active', 403, 'FORBIDDEN', '该账号当前无法重新开放信息。');
    if (row.status !== status) {
      db.prepare('UPDATE campus_service_entries SET status = ?, resolved_at = ? WHERE id = ?')
        .run(status, status === 'resolved' ? nowIso() : null, row.id);
      audit(req, 'campus_service.status', 'campus_service', row.id, { board, status });
    }
    return serialize(entryOf(db, board, req.params.id), viewer);
  });
  res.json({ item });
});

campusServicesRouter.delete('/:board/:id', (req, res) => {
  const board = boardOf(req);
  const viewer = req.auth.user;
  const db = getDb();
  atomic(db, () => {
    const row = entryOf(db, board, req.params.id);
    assert(row.author_id === viewer.id || viewer.role === 'admin', 403, 'FORBIDDEN', '无法撤下他人发布的信息。');
    const now = nowIso();
    db.prepare('UPDATE campus_service_entries SET deleted_at = ? WHERE id = ?').run(now, row.id);
    if (row.feed_post_id) {
      db.prepare('UPDATE posts SET deleted_at = ?, deleted_by = ? WHERE id = ? AND deleted_at IS NULL')
        .run(now, viewer.id, row.feed_post_id);
    }
    audit(req, 'campus_service.delete', 'campus_service', row.id, { board, feedPostId: row.feed_post_id });
  });
  res.json({ ok: true });
});
