import { Router } from 'express';
import { getDb } from './db.js';
import { ApiError } from './errors.js';
import { getMarketDmProduct } from './market.js';
import { audit, rateLimit, requireActive, requireAuth } from './security.js';
import { nowIso, pagination } from './utils.js';

// Match only the old DM notification format. Keep the rows for history/recovery, not in the system inbox.
const legacyDmNotice = `(title = '收到私信' AND body LIKE '% 发来了一条私信。'
  AND COALESCE(href, '') GLOB '/messages[?]userId=[1-9]*'
  AND substr(href, length('/messages?userId=') + 1) NOT GLOB '*[^0-9]*')`;

export function initSocialSchema(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('PRAGMA table_info(users)').all().some(({ name }) => name === 'avatar_id')) {
      db.exec('ALTER TABLE users ADD COLUMN avatar_id TEXT REFERENCES uploads(id) ON DELETE SET NULL');
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_users_avatar ON users(avatar_id) WHERE avatar_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS friendships (
        user_low INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_high INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        requested_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
        PRIMARY KEY (user_low, user_high),
        CHECK (user_low < user_high AND requested_by IN (user_low, user_high))
      );
      CREATE INDEX IF NOT EXISTS idx_friendships_high ON friendships(user_high, user_low);
      CREATE TABLE IF NOT EXISTS user_blocks (
        blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (blocker_id, blocked_id),
        CHECK (blocker_id <> blocked_id)
      );
      CREATE TABLE IF NOT EXISTS direct_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        product_id INTEGER,
        created_at TEXT NOT NULL,
        CHECK (sender_id <> recipient_id)
      );
      CREATE INDEX IF NOT EXISTS idx_dm_sender ON direct_messages(sender_id, recipient_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_dm_recipient ON direct_messages(recipient_id, sender_id, id DESC);
      CREATE TABLE IF NOT EXISTS notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        href TEXT,
        created_at TEXT NOT NULL,
        read_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id) WHERE read_at IS NULL;
    `);
    if (!db.prepare('PRAGMA table_info(direct_messages)').all().some(({ name }) => name === 'read_at')) {
      db.exec('ALTER TABLE direct_messages ADD COLUMN read_at TEXT');
      // Old notices had no message IDs. Keep the newest incoming message unread
      // in each thread with a legacy unread notice; don't flag the whole history.
      db.prepare(`UPDATE direct_messages AS m SET read_at = ?
        WHERE m.id <> (SELECT MAX(d.id) FROM direct_messages AS d
          WHERE d.recipient_id = m.recipient_id AND d.sender_id = m.sender_id)
        OR NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = m.recipient_id
          AND n.read_at IS NULL AND n.href = '/messages?userId=' || m.sender_id AND ${legacyDmNotice})`).run(nowIso());
    }
    db.exec(`CREATE INDEX IF NOT EXISTS idx_dm_unread ON direct_messages(recipient_id, sender_id, id) WHERE read_at IS NULL;
      COMMIT;`);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function localHref(href) {
  return typeof href === 'string' && /^\/(?!\/)[^\\\u0000-\u0020\u007f]*$/u.test(href) ? href : null;
}

// Works inside its caller's transaction (including marketplace order transactions).
export function notify(db, userId, { title, body = '', href = null }) {
  db.prepare(`INSERT INTO notifications (user_id, title, body, href, created_at)
    VALUES (?, ?, ?, ?, ?)`).run(userId, title, body, localHref(href), nowIso());
}

function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function socialId(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/u.test(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function peerFor(db, rawId, actorId) {
  const id = socialId(rawId);
  if (id === actorId) throw new ApiError(400, 'SELF_CONTACT', '不能对自己执行此操作。');
  const row = id && db.prepare('SELECT id, nickname, avatar_seed, avatar_id, status FROM users WHERE id = ?').get(id);
  if (!row) throw new ApiError(404, 'USER_NOT_FOUND', '这位同学不存在。');
  return row;
}

function contactDto(row) {
  return { id: row.id, nickname: row.nickname, avatarSeed: row.avatar_seed, avatarId: row.avatar_id };
}

function pair(actorId, peerId) {
  return [Math.min(actorId, peerId), Math.max(actorId, peerId)];
}

export function relationshipFor(db, actorId, peerId, status) {
  if (actorId === peerId) return 'self';
  const block = db.prepare(`SELECT blocker_id FROM user_blocks
    WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`)
    .all(actorId, peerId, peerId, actorId);
  if (block.some(({ blocker_id }) => blocker_id === actorId)) return 'blocked';
  if (status === 'banned' || block.length) return 'unavailable';
  const row = db.prepare('SELECT status, requested_by FROM friendships WHERE user_low = ? AND user_high = ?')
    .get(...pair(actorId, peerId));
  if (row?.status === 'accepted') return 'friends';
  if (!row) return 'none';
  return row.requested_by === actorId ? 'outgoing' : 'incoming';
}

const changeLimit = rateLimit({ windowMs: 60_000, max: 20, key: (req) => req.auth.user.id });
const sendLimit = rateLimit({ windowMs: 60_000, max: 25, key: (req) => req.auth.user.id });
const recipientSearchLimit = rateLimit({ windowMs: 60_000, max: 30, key: (req) => req.auth.user.id });
export const socialRouter = Router();

socialRouter.get('/social/recipients/search', requireAuth, recipientSearchLimit, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q || q.length > 64) {
    throw new ApiError(400, 'INVALID_RECIPIENT_QUERY', '请输入 1–64 字的昵称或数字 UID。');
  }
  const actorId = req.auth.user.id;
  const uid = socialId(q);
  const rows = getDb().prepare(`SELECT u.id, u.nickname, u.avatar_seed, u.avatar_id
    FROM users u
    WHERE u.id <> ? AND u.status <> 'banned'
      AND (u.id = ? OR instr(lower(u.nickname), lower(?)) > 0)
      AND NOT EXISTS (SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM user_blocks WHERE blocker_id = u.id AND blocked_id = ?)
    ORDER BY CASE WHEN u.id = ? THEN 0 WHEN lower(u.nickname) = lower(?) THEN 1 ELSE 2 END, u.nickname, u.id
    LIMIT 10`).all(actorId, uid, q, actorId, actorId, uid, q);
  res.json({ items: rows.map(contactDto) });
});

socialRouter.post('/social/users/:id/relationship', requireAuth, changeLimit, (req, res) => {
  const db = getDb();
  const actor = req.auth.user;
  const action = req.body?.action;
  if (!['request', 'accept', 'remove', 'block', 'unblock'].includes(action)) {
    throw new ApiError(400, 'INVALID_ACTION', '不支持的好友操作。');
  }
  if (actor.status === 'muted' && ['request', 'accept'].includes(action)) {
    throw new ApiError(403, 'MUTED', '禁言期间不能发起或接受好友请求。');
  }
  const relationship = transaction(db, () => {
    const peer = peerFor(db, req.params.id, actor.id);
    const current = relationshipFor(db, actor.id, peer.id, peer.status);
    const key = pair(actor.id, peer.id);
    if (action === 'request' && current === 'none') {
      db.prepare("INSERT INTO friendships VALUES (?, ?, ?, 'pending')").run(...key, actor.id);
      notify(db, peer.id, { title: '好友请求', body: `${actor.nickname} 想加你为好友。`, href: `/u/${actor.id}` });
    } else if (action === 'accept' && current === 'incoming') {
      db.prepare("UPDATE friendships SET status = 'accepted' WHERE user_low = ? AND user_high = ?").run(...key);
      notify(db, peer.id, { title: '好友请求已接受', body: `${actor.nickname} 接受了你的好友请求。`, href: `/u/${actor.id}` });
    } else if (action === 'remove' && ['friends', 'outgoing', 'incoming'].includes(current)) {
      db.prepare('DELETE FROM friendships WHERE user_low = ? AND user_high = ?').run(...key);
    } else if (action === 'block' && current !== 'blocked') {
      db.prepare('INSERT INTO user_blocks VALUES (?, ?)').run(actor.id, peer.id);
      db.prepare('DELETE FROM friendships WHERE user_low = ? AND user_high = ?').run(...key);
    } else if (action === 'unblock' && current === 'blocked') {
      db.prepare('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?').run(actor.id, peer.id);
    } else {
      throw new ApiError(409, 'RELATIONSHIP_CHANGED', '当前无法执行此操作，请刷新后重试。');
    }
    audit(req, `social.${action}`, 'user', peer.id);
    return relationshipFor(db, actor.id, peer.id, peer.status);
  });
  res.json({ relationship });
});

socialRouter.get('/social/contacts', requireAuth, (req, res) => {
  const actorId = req.auth.user.id;
  const db = getDb();
  const category = req.query.category;
  const { page, pageSize, offset } = pagination(req.query, { defaultLimit: 25, maxLimit: 50 });
  const hasUnread = db.prepare(`SELECT 1 FROM direct_messages WHERE recipient_id = ? AND sender_id = ? AND read_at IS NULL LIMIT 1`);
  let rows;
  if (category === 'connections') {
    rows = db.prepare(`WITH peers AS (
      SELECT user_high AS peer_id FROM friendships WHERE user_low = ?
      UNION SELECT user_low FROM friendships WHERE user_high = ?
      UNION SELECT blocked_id FROM user_blocks WHERE blocker_id = ?
    ) SELECT u.id, u.nickname, u.avatar_seed, u.avatar_id, u.status FROM peers p JOIN users u ON u.id = p.peer_id
      ORDER BY u.nickname, u.id LIMIT ? OFFSET ?`).all(actorId, actorId, actorId, pageSize + 1, offset);
  } else {
    rows = db.prepare(`WITH peers AS (
      SELECT recipient_id AS peer_id, MAX(id) AS newest FROM direct_messages WHERE sender_id = ? GROUP BY recipient_id
      UNION ALL SELECT sender_id, MAX(id) FROM direct_messages WHERE recipient_id = ? GROUP BY sender_id
    ), recent AS (SELECT peer_id, MAX(newest) AS newest FROM peers GROUP BY peer_id)
    SELECT u.id, u.nickname, u.avatar_seed, u.avatar_id, u.status FROM recent r JOIN users u ON u.id = r.peer_id
      ORDER BY r.newest DESC LIMIT ? OFFSET ?`).all(actorId, actorId, pageSize + 1, offset);
  }
  res.json({ page, hasMore: rows.length > pageSize, items: rows.slice(0, pageSize).map((row) => ({
    ...contactDto(row), relationship: relationshipFor(db, actorId, row.id, row.status),
    unread: !!hasUnread.get(actorId, row.id),
  })) });
});

socialRouter.get('/social/messages/unread', requireAuth, (req, res) => {
  const unread = getDb().prepare('SELECT 1 FROM direct_messages WHERE recipient_id = ? AND read_at IS NULL LIMIT 1')
    .get(req.auth.user.id);
  res.json({ unread: !!unread });
});

{
  function messageDto(row, getProduct) {
    return {
      id: row.id, senderId: row.sender_id, body: row.body, createdAt: row.created_at,
      product: row.product_id == null ? null : { id: row.product_id, title: getProduct(row.product_id)?.title ?? null },
    };
  }

  socialRouter.get('/social/messages/:id', requireAuth, (req, res) => {
    const db = getDb();
    const viewer = req.auth.user;
    const peer = peerFor(db, req.params.id, viewer.id);
    const before = socialId(req.query.before) ?? Number.MAX_SAFE_INTEGER;
    const contextId = socialId(req.query.productId);
    const products = new Map();
    function getProduct(id) {
      if (!products.has(id)) products.set(id, getMarketDmProduct(db, id, viewer));
      return products.get(id);
    }
    const context = contextId && getProduct(contextId);
    // Snapshot the read boundary first so a message arriving during this GET can't be acknowledged unseen.
    const unreadThroughId = before === Number.MAX_SAFE_INTEGER ? db.prepare(`SELECT id FROM direct_messages
      WHERE recipient_id = ? AND sender_id = ? AND read_at IS NULL ORDER BY id DESC LIMIT 1`).get(viewer.id, peer.id)?.id ?? null : null;
    const rows = db.prepare(`SELECT id, sender_id, body, product_id, created_at FROM direct_messages
      WHERE id < ? AND ((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))
      ORDER BY id DESC LIMIT 51`).all(before, viewer.id, peer.id, peer.id, viewer.id);
    res.json({
      unreadThroughId,
      peer: contactDto(peer), relationship: relationshipFor(db, viewer.id, peer.id, peer.status),
      items: rows.slice(0, 50).reverse().map((row) => messageDto(row, getProduct)),
      nextBefore: rows.length > 50 ? rows[49].id : null,
      context: context && [viewer.id, peer.id].includes(context.sellerId) ? { id: context.id, title: context.title } : null,
    });
  });

  socialRouter.post('/social/messages/:id/read', requireAuth, (req, res) => {
    const db = getDb();
    const viewerId = req.auth.user.id;
    const throughId = socialId(req.body?.throughId);
    if (!throughId) throw new ApiError(400, 'INVALID_MESSAGE', '私信编号不正确。');
    const peer = peerFor(db, req.params.id, viewerId);
    const seen = db.prepare('SELECT 1 FROM direct_messages WHERE id = ? AND recipient_id = ? AND sender_id = ?')
      .get(throughId, viewerId, peer.id);
    if (!seen) throw new ApiError(404, 'MESSAGE_NOT_FOUND', '这条私信不存在。');
    const { changes } = db.prepare(`UPDATE direct_messages SET read_at = ?
      WHERE recipient_id = ? AND sender_id = ? AND id <= ? AND read_at IS NULL`)
      .run(nowIso(), viewerId, peer.id, throughId);
    res.json({ changed: changes > 0 });
  });

  socialRouter.post('/social/messages/:id', requireActive, sendLimit, (req, res) => {
    const viewer = req.auth.user;
    const db = getDb();
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body || body.length > 2000) throw new ApiError(400, 'INVALID_MESSAGE', '请输入 1–2000 字的私信。');
    const productId = socialId(req.body?.productId);
    if (req.body?.productId != null && !productId) throw new ApiError(400, 'INVALID_PRODUCT', '商品编号不正确。');
    const item = transaction(db, () => {
      const peer = peerFor(db, req.params.id, viewer.id);
      if (['blocked', 'unavailable'].includes(relationshipFor(db, viewer.id, peer.id, peer.status))) {
        throw new ApiError(403, 'MESSAGING_UNAVAILABLE', '目前不能向该用户发送私信。');
      }
      const product = productId ? getMarketDmProduct(db, productId, viewer) : null;
      if (productId && (!product || ![viewer.id, peer.id].includes(product.sellerId))) {
        throw new ApiError(404, 'PRODUCT_NOT_AVAILABLE', '此商品不可用，或不属于这段会话。');
      }
      const createdAt = nowIso();
      const { lastInsertRowid } = db.prepare(`INSERT INTO direct_messages
        (sender_id, recipient_id, body, product_id, created_at) VALUES (?, ?, ?, ?, ?)`)
        .run(viewer.id, peer.id, body, productId, createdAt);
      const id = Number(lastInsertRowid);
      audit(req, 'dm.send', 'direct_message', id, { recipientId: peer.id, productId });
      return messageDto({ id, sender_id: viewer.id, body, product_id: productId, created_at: createdAt }, () => product);
    });
    res.status(201).json({ item });
  });
}

function unreadCount(db, userId) {
  return db.prepare(`SELECT COUNT(*) AS n FROM notifications
    WHERE user_id = ? AND read_at IS NULL AND NOT ${legacyDmNotice}`).get(userId).n;
}

socialRouter.get('/notifications/unread', requireAuth, (req, res) => {
  res.json({ unread: unreadCount(getDb(), req.auth.user.id) });
});

socialRouter.get('/notifications', requireAuth, (req, res) => {
  const db = getDb();
  const userId = req.auth.user.id;
  const { page, pageSize, offset } = pagination(req.query, { defaultLimit: 20, maxLimit: 50 });
  const rows = db.prepare(`SELECT id, title, body, href, created_at, read_at FROM notifications
    WHERE user_id = ? AND NOT ${legacyDmNotice} ORDER BY id DESC LIMIT ? OFFSET ?`).all(userId, pageSize + 1, offset);
  res.json({ page, hasMore: rows.length > pageSize, unread: unreadCount(db, userId), items: rows.slice(0, pageSize).map((row) => ({
    id: row.id, title: row.title, body: row.body, href: localHref(row.href), createdAt: row.created_at, readAt: row.read_at,
  })) });
});

socialRouter.post('/notifications/read', requireAuth, (req, res) => {
  const db = getDb();
  const userId = req.auth.user.id;
  if (req.body?.all === true) {
    db.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL
      AND NOT ${legacyDmNotice}`).run(nowIso(), userId);
  } else {
    const id = socialId(req.body?.id);
    if (!id) throw new ApiError(400, 'INVALID_NOTIFICATION', '通知编号不正确。');
    db.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL
      AND NOT ${legacyDmNotice}`).run(nowIso(), userId, id);
  }
  res.json({ unread: unreadCount(db, userId) });
});
