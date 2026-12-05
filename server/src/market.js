import { Router } from 'express';
import { getDb } from './db.js';
import { assert } from './errors.js';
import { audit, rateLimit, requireActive, requireAdmin, requireAuth } from './security.js';
import { screenContent } from './moderation.js';

const SETTLEMENT_WINDOW = 15 * 24 * 60 * 60 * 1000;
const APPEAL_WINDOW = 10 * 24 * 60 * 60 * 1000;
const IMAGE_ID = /^[A-Za-z0-9_-]{24}$/;
const PRICE_LIMIT = 100_000_000; // ¥1,000,000.00, stored entirely in integer fen.
const CATEGORIES = new Set(['教材', '数码', '文具', '图书', '生活用品', '运动用品', '其他']);
const DEMO_PROVIDERS = {
  wechat: { label: '微信支付', simulate: (price) => price },
  alipay: { label: '支付宝', simulate: (price) => price },
};
const orderHref = (id) => `/market/orders#order-${id}`;
const productHref = (id) => `/market/product/${id}`;
const nowIso = () => new Date().toISOString();

export function initMarket(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS market_products (
      id INTEGER PRIMARY KEY AUTOINCREMENT, seller_id INTEGER NOT NULL REFERENCES users(id),
      title TEXT NOT NULL, body_md TEXT NOT NULL,
      price_fen INTEGER NOT NULL CHECK (price_fen BETWEEN 1 AND 100000000),
      visibility TEXT NOT NULL CHECK (visibility IN ('public','private')),
      moderation_reason TEXT, deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '其他', handoff_completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_market_catalog ON market_products (visibility, deleted_at, id DESC);
    CREATE INDEX IF NOT EXISTS idx_market_seller ON market_products (seller_id, deleted_at, id DESC);
    CREATE TABLE IF NOT EXISTS market_product_tags (
      product_id INTEGER NOT NULL REFERENCES market_products(id) ON DELETE CASCADE,
      name TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (product_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_market_tag_name ON market_product_tags (name, product_id);
    CREATE TABLE IF NOT EXISTS market_product_images (
      product_id INTEGER NOT NULL REFERENCES market_products(id) ON DELETE CASCADE,
      upload_id TEXT NOT NULL UNIQUE REFERENCES uploads(id) ON DELETE RESTRICT,
      position INTEGER NOT NULL,
      PRIMARY KEY (product_id, position)
    );
    CREATE TABLE IF NOT EXISTS market_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES market_products(id),
      buyer_id INTEGER NOT NULL REFERENCES users(id), seller_id INTEGER NOT NULL REFERENCES users(id),
      product_title TEXT NOT NULL, price_fen INTEGER NOT NULL, provider TEXT NOT NULL CHECK (provider IN ('wechat','alipay')),
      status TEXT NOT NULL CHECK (status IN ('held','nonreceipt','disputed','settled','refunded')),
      paid_at TEXT NOT NULL, settle_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      resolution TEXT, decision_reason TEXT, decided_by INTEGER REFERENCES users(id),
      dispute_reason TEXT, seller_evidence_md TEXT, seller_evidence_at TEXT, nonreceipt_at TEXT,
      CHECK (buyer_id <> seller_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_market_single_sale ON market_orders (product_id) WHERE status <> 'refunded';
    CREATE INDEX IF NOT EXISTS idx_market_product_orders ON market_orders (product_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_market_orders_settle ON market_orders (status, settle_at);
    CREATE INDEX IF NOT EXISTS idx_market_orders_buyer ON market_orders (buyer_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_market_orders_seller ON market_orders (seller_id, id DESC);
    CREATE TABLE IF NOT EXISTS market_order_evidence (
      order_id INTEGER NOT NULL REFERENCES market_orders(id) ON DELETE CASCADE,
      upload_id TEXT NOT NULL UNIQUE REFERENCES uploads(id) ON DELETE RESTRICT,
      position INTEGER NOT NULL,
      PRIMARY KEY (order_id, position)
    );
    CREATE TABLE IF NOT EXISTS market_restore_appeals (
      id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES market_products(id),
      author_id INTEGER NOT NULL REFERENCES users(id), body_md TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
      reason TEXT, reviewer_id INTEGER REFERENCES users(id), created_at TEXT NOT NULL, decided_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_market_single_appeal ON market_restore_appeals(product_id) WHERE status = 'pending';
  `);
  const columns = new Set(db.prepare('PRAGMA table_info(market_products)').all().map(({ name }) => name));
  if (!columns.has('category')) db.exec("ALTER TABLE market_products ADD COLUMN category TEXT NOT NULL DEFAULT '其他'");
  if (!columns.has('handoff_completed_at')) db.exec('ALTER TABLE market_products ADD COLUMN handoff_completed_at TEXT');
  if (!db.prepare('PRAGMA table_info(market_orders)').all().some(({ name }) => name === 'nonreceipt_at')) {
    transaction(db, () => {
      db.exec('ALTER TABLE market_orders ADD COLUMN nonreceipt_at TEXT');
      // A legacy order still in nonreceipt has not been updated since the buyer's report.
      db.exec("UPDATE market_orders SET nonreceipt_at = updated_at WHERE status = 'nonreceipt'");
      // Later updates overwrite updated_at. Recover the original report from the audit event, not the review/evidence time.
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'audit_logs'").get()) {
        db.exec(`UPDATE market_orders AS o SET nonreceipt_at = reports.reported_at
          FROM (SELECT target_id, actor_user_id, MIN(created_at) AS reported_at FROM audit_logs
            WHERE action = 'market.order.nonreceipt' AND target_type = 'market_order' GROUP BY target_id, actor_user_id) AS reports
          WHERE reports.target_id = CAST(o.id AS TEXT) AND reports.actor_user_id = o.buyer_id AND o.nonreceipt_at IS NULL`);
      }
    });
  }
}

// Runs inside the account purge transaction, before its upload and user deletions.
// Audit entries are action snapshots and deliberately remain in audit_logs.
export function purgeMarketAccount(db, userId) {
  db.prepare('DELETE FROM market_restore_appeals WHERE author_id = ? OR product_id IN (SELECT id FROM market_products WHERE seller_id = ?)').run(userId, userId);
  db.prepare('DELETE FROM market_orders WHERE buyer_id = ? OR seller_id = ? OR product_id IN (SELECT id FROM market_products WHERE seller_id = ?)').run(userId, userId, userId);
  db.prepare('DELETE FROM market_products WHERE seller_id = ?').run(userId);
  db.prepare('UPDATE market_orders SET decided_by = NULL WHERE decided_by = ?').run(userId);
  db.prepare('UPDATE market_restore_appeals SET reviewer_id = NULL WHERE reviewer_id = ?').run(userId);
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function notice(notify, db, userId, title, body, href) {
  notify?.(db, userId, { title, body, href });
}

export function settleMarketOrders(db, { notify, now = nowIso(), limit = 250 } = {}) {
  if (!db.prepare("SELECT 1 FROM market_orders WHERE status = 'held' AND settle_at <= ? LIMIT 1").get(now)) return 0;
  return transaction(db, () => {
    const rows = db.prepare("SELECT * FROM market_orders WHERE status = 'held' AND settle_at <= ? ORDER BY settle_at, id LIMIT ?").all(now, limit);
    const settle = db.prepare("UPDATE market_orders SET status = 'settled', resolution = 'timeout', updated_at = ? WHERE id = ?");
    for (const row of rows) {
      settle.run(now, row.id);
      for (const userId of [row.buyer_id, row.seller_id]) {
        notice(notify, db, userId, '演示订单已自动确认', `「${row.product_title}」付款满 15 天且未提出异议，已标记为模拟结算。`, orderHref(row.id));
      }
    }
    return rows.length;
  });
}

function idFrom(value) {
  assert(/^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0, 400, 'INVALID_ID', '编号无效。');
  return Number(value);
}

function text(value, min, max, label) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  assert(trimmed.length >= min && trimmed.length <= max && !trimmed.includes('\0'), 400, 'INVALID_MARKET_CONTENT', `${label}须为 ${min}–${max} 个字符。`);
  return trimmed;
}

function imageIds(value, max) {
  assert(Array.isArray(value) && value.length >= 1 && value.length <= max &&
    value.every((id) => typeof id === 'string' && IMAGE_ID.test(id)) && new Set(value).size === value.length,
  400, 'INVALID_IMAGES', `请选择 1–${max} 张不同的图片。`);
  return value;
}

function tagNames(value) {
  assert(Array.isArray(value) && value.length >= 1 && value.length <= 5, 400, 'INVALID_TAGS', '请选择 1–5 个商品标签。');
  const tags = value.map((tag) => text(tag, 1, 21, '商品标签').replace(/^#/, '').trim().normalize('NFC'));
  assert(tags.every((tag) => tag.length > 0 && tag.length <= 20 && !/[#\r\n]/.test(tag)), 400, 'INVALID_TAGS', '商品标签须为 1–20 个字符，不能包含换行或井号。');
  return [...new Map(tags.map((tag) => [tag.toLowerCase(), tag])).values()];
}

function productData(input = {}) {
  if (!input || typeof input !== 'object') input = {};
  const { priceFen, visibility } = input;
  assert(Number.isSafeInteger(priceFen) && priceFen > 0 && priceFen <= PRICE_LIMIT, 400, 'INVALID_PRICE', '商品价格须在 ¥0.01–¥1,000,000.00 之间。');
  assert(visibility === 'public' || visibility === 'private', 400, 'INVALID_VISIBILITY', '商品可见性无效。');
  const category = input.category;
  assert(category === undefined || CATEGORIES.has(category), 400, 'INVALID_CATEGORY', '请选择有效的商品分类。');
  return { title: text(input.title, 2, 100, '商品名称'), body: text(input.body, 1, 15000, '商品介绍'), priceFen,
    visibility, category, imageIds: imageIds(input.imageIds, 8), tags: tagNames(input.tags) };
}

const PRODUCT_SELECT = `SELECT p.*, u.nickname AS seller_name, u.status AS seller_status,
  o.status AS sale_status, o.buyer_id AS sale_buyer_id, o.resolution AS sale_resolution, o.nonreceipt_at AS sale_nonreceipt_at
  FROM market_products p JOIN users u ON u.id = p.seller_id
  LEFT JOIN market_orders o ON o.id = (SELECT id FROM market_orders WHERE product_id = p.id ORDER BY id DESC LIMIT 1)`;

function activeProduct(db, id) {
  return db.prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND p.deleted_at IS NULL`).get(id);
}

function visibleProduct(row, viewer) {
  return Boolean(row && viewer && viewer.status !== 'banned' &&
    (row.seller_id === viewer.id || viewer.role === 'admin' ||
      (row.visibility === 'public' && row.seller_status !== 'banned' && (!row.sale_status || row.sale_buyer_id === viewer.id))));
}

export function getMarketDmProduct(db, id, viewer) {
  if (!['number', 'string'].includes(typeof id) || !/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) return null;
  const row = activeProduct(db, Number(id));
  if (!visibleProduct(row, viewer)) return null;
  return { id: row.id, title: row.title, sellerId: row.seller_id };
}

export function canReadMarketUpload(db, upload, viewer) {
  if (!upload || !viewer || viewer.status === 'banned') return false;
  if (Number(upload.owner_id) === viewer.id) return true;
  if (upload.purpose === 'market_product') {
    const row = db.prepare('SELECT product_id FROM market_product_images WHERE upload_id = ?').get(upload.id);
    const product = row && activeProduct(db, row.product_id);
    return Boolean(product && product.seller_id === Number(upload.owner_id) && visibleProduct(product, viewer));
  }
  if (upload.purpose === 'market_evidence') {
    // Transaction evidence is private to the uploader and reviewing administrators.
    return viewer.role === 'admin' && Boolean(db.prepare(`SELECT 1 FROM market_order_evidence e
      JOIN market_orders o ON o.id = e.order_id WHERE e.upload_id = ? AND o.seller_id = ?`).get(upload.id, upload.owner_id));
  }
  return false;
}

function editBlock(row, viewer) {
  if (row?.seller_id !== viewer?.id || !row) return [404, 'PRODUCT_NOT_FOUND', '只有商品发布者可以编辑此商品。'];
  if (row.seller_status === 'muted') return [403, 'MUTED', '你的账号当前处于禁言状态，暂时无法编辑商品。'];
  if (row.seller_status === 'banned') return [403, 'BANNED', '该账号已被封禁。'];
  if (row.handoff_completed_at) return [409, 'PRODUCT_LOCKED', '商品已完成线下交接，不可再编辑。'];
  if (row.sale_status === 'settled') return [409, 'PRODUCT_LOCKED', '商品已售出，历史交易信息不可修改。'];
  if (row.sale_status === 'refunded') return [409, 'PRODUCT_LOCKED', '商品已退款并下架，历史交易信息不可修改。'];
  if (row.sale_status) return [409, 'PRODUCT_LOCKED', '商品有进行中的订单，订单结束前不能编辑。'];
  return null;
}

function assertCanEdit(row, viewer) {
  const block = editBlock(row, viewer);
  if (block) assert(false, ...block);
}

function buyerOutcome(status, resolution, nonreceiptAt) {
  if (resolution === 'buyer') return 'received';
  if (nonreceiptAt || status === 'nonreceipt' || status === 'disputed' ||
      resolution === 'admin_received' || resolution === 'admin_not_received') return 'not_received';
  return null;
}

function appealDeadline(row) {
  const reportedAt = Date.parse(row.nonreceipt_at);
  return Number.isFinite(reportedAt) ? new Date(reportedAt + APPEAL_WINDOW).toISOString() : null;
}

function mapProduct(db, row, { detail = false, viewer } = {}) {
  const images = db.prepare(`SELECT upload_id FROM market_product_images WHERE product_id = ? ORDER BY position ${detail ? '' : 'LIMIT 1'}`).all(row.id).map((image) => image.upload_id);
  const tags = db.prepare('SELECT name FROM market_product_tags WHERE product_id = ? ORDER BY name').all(row.id).map((tag) => tag.name);
  const privileged = viewer && (viewer.id === row.seller_id || viewer.role === 'admin');
  const editReason = editBlock(row, viewer)?.[2] ?? null;
  const handoffCompleted = Boolean(row.handoff_completed_at);
  const buyerAvailable = !row.sale_status && !handoffCompleted && row.visibility === 'public' && row.seller_status !== 'banned';
  return { id: row.id, title: row.title, priceFen: row.price_fen, category: row.category, buyerAvailable, handoffCompleted,
    canEdit: !editReason, editReason,
    visibilityEditReason: row.moderation_reason && privileged ? '管理员已限制公开。你可以编辑商品内容，恢复公开须先申诉。' : null,
    canCompleteHandoff: !editReason && buyerAvailable,
    canAppeal: Boolean(viewer?.id === row.seller_id && row.moderation_reason),
    saleStatus: row.sale_status || null, saleBuyerOutcome: buyerOutcome(row.sale_status, row.sale_resolution, row.sale_nonreceipt_at),
    saleResolution: row.sale_resolution,
    sellerId: row.seller_id, sellerName: row.seller_name, visibility: row.visibility,
    imageIds: images, tags, updatedAt: row.updated_at,
    ...(detail ? { body: row.body_md, moderationReason: privileged ? row.moderation_reason : null,
      restoreAppeal: privileged ? db.prepare(`SELECT id, status, reason FROM market_restore_appeals
        WHERE product_id = ? ORDER BY id DESC LIMIT 1`).get(row.id) || null : null } : {}) };
}

function replaceProductRelations(db, id, ownerId, data) {
  db.prepare('DELETE FROM market_product_images WHERE product_id = ?').run(id);
  db.prepare('DELETE FROM market_product_tags WHERE product_id = ?').run(id);
  const attach = db.prepare(`INSERT INTO market_product_images (product_id, upload_id, position)
    SELECT ?, id, ? FROM uploads WHERE id = ? AND owner_id = ? AND purpose = 'market_product'
    AND NOT EXISTS (SELECT 1 FROM market_product_images WHERE upload_id = uploads.id)`);
  data.imageIds.forEach((image, i) => {
    assert(attach.run(id, i, image, ownerId).changes, 400, 'INVALID_IMAGES', '商品图片无效，请重新上传。');
  });
  const tag = db.prepare('INSERT INTO market_product_tags (product_id, name) VALUES (?, ?)');
  for (const name of data.tags) tag.run(id, name);
}

const ORDER_SELECT = `SELECT o.*, b.nickname AS buyer_name, s.nickname AS seller_name FROM market_orders o
  JOIN users b ON b.id = o.buyer_id JOIN users s ON s.id = o.seller_id`;
function orderById(db, id) {
  return db.prepare(`${ORDER_SELECT} WHERE o.id = ?`).get(id);
}
function mapOrder(db, row, viewer) {
  const readEvidence = viewer.role === 'admin' || viewer.id === row.seller_id;
  return { id: row.id, productId: row.product_id, productTitle: row.product_title, priceFen: row.price_fen,
    buyerOutcome: buyerOutcome(row.status, row.resolution, row.nonreceipt_at),
    appealDeadline: appealDeadline(row),
    provider: row.provider, status: row.status, resolution: row.resolution, decisionReason: row.decision_reason,
    buyerId: row.buyer_id, buyerName: row.buyer_name, sellerId: row.seller_id, sellerName: row.seller_name,
    paidAt: row.paid_at, settleAt: row.settle_at, updatedAt: row.updated_at, disputeReason: row.dispute_reason,
    evidenceSubmitted: Boolean(row.seller_evidence_at), evidenceBody: readEvidence ? row.seller_evidence_md : null,
    evidenceIds: readEvidence ? db.prepare('SELECT upload_id FROM market_order_evidence WHERE order_id = ? ORDER BY position').all(row.id).map((item) => item.upload_id) : [] };
}

export function marketRouter({ notify } = {}) {
  const router = Router();
  router.use(requireAuth);
  const writeLimit = rateLimit({ windowMs: 60_000, max: 30, key: (req) => req.auth.user.id });
  async function screen(data) {
    const verdict = await screenContent({ type: 'post', title: data.title, body: data.body });
    assert(verdict.decision !== 'reject', 422, 'MODERATION_REJECTED', '这段内容暂时无法发布，请修改后再试。');
  }

  router.get('/products', (req, res) => {
    const db = getDb();
    const viewer = req.auth.user;
    const mine = req.query.mine === '1';
    const tag = req.query.tag ? text(req.query.tag, 1, 20, '商品标签') : null;
    const q = req.query.q ? text(req.query.q, 1, 100, '商品名称关键词') : null;
    const category = req.query.category || null;
    assert(category === null || CATEGORIES.has(category), 400, 'INVALID_CATEGORY', '请选择有效的商品分类。');
    const onlyAvailable = req.query.available === '1';
    const before = req.query.before ? idFrom(req.query.before) : null;
    const rows = db.prepare(`${PRODUCT_SELECT}
      WHERE p.deleted_at IS NULL AND (? IS NULL OR p.id < ?)
      AND ${mine ? 'p.seller_id = ?' : "p.seller_id <> ? AND p.visibility = 'public' AND u.status <> 'banned' AND o.id IS NULL"}
      AND (? IS NULL OR EXISTS(SELECT 1 FROM market_product_tags t WHERE t.product_id = p.id AND t.name = ?))
      AND (? IS NULL OR instr(lower(p.title), lower(?)) > 0)
      AND (? IS NULL OR p.category = ?)
      AND (? = 0 OR (p.visibility = 'public' AND u.status <> 'banned' AND p.handoff_completed_at IS NULL AND o.id IS NULL))
      ORDER BY p.id DESC LIMIT 25`).all(before, before, viewer.id, tag, tag, q, q, category, category, Number(onlyAvailable));
    res.json({ items: rows.slice(0, 24).map((row) => mapProduct(db, row, { viewer })), next: rows.length > 24 ? rows[23].id : null });
  });

  router.get('/products/:id', (req, res) => {
    const db = getDb();
    const viewer = req.auth.user;
    const row = activeProduct(db, idFrom(req.params.id));
    assert(visibleProduct(row, viewer), 404, 'PRODUCT_NOT_FOUND', '商品不存在或不可见。');
    res.json({ product: mapProduct(db, row, { detail: true, viewer }) });
  });

  router.post('/products', requireActive, writeLimit, async (req, res) => {
    const data = productData(req.body);
    await screen(data);
    const db = getDb();
    const viewer = req.auth.user;
    const id = transaction(db, () => {
      const now = nowIso();
      const result = db.prepare(`INSERT INTO market_products (seller_id, title, body_md, price_fen, visibility, category, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(viewer.id, data.title, data.body, data.priceFen, data.visibility, data.category ?? '其他', now, now);
      const productId = Number(result.lastInsertRowid);
      replaceProductRelations(db, productId, viewer.id, data);
      audit(req, 'market.product.create', 'market_product', productId, { title: data.title, priceFen: data.priceFen });
      return productId;
    });
    res.status(201).json({ product: mapProduct(db, activeProduct(db, id), { detail: true, viewer }) });
  });

  router.patch('/products/:id', writeLimit, async (req, res) => {
    const db = getDb();
    const id = idFrom(req.params.id);
    const viewer = req.auth.user;
    assertCanEdit(activeProduct(db, id), viewer);
    const data = productData(req.body);
    await screen(data);
    transaction(db, () => {
      const row = activeProduct(db, id);
      assertCanEdit(row, viewer);
      assert(!row.moderation_reason || data.visibility === 'private', 403, 'MODERATED_PRODUCT', '商品被管理员设为仅自己可见，请先申诉。');
      db.prepare(`UPDATE market_products SET title = ?, body_md = ?, price_fen = ?, visibility = ?, category = ?, updated_at = ? WHERE id = ?`)
        .run(data.title, data.body, data.priceFen, data.visibility, data.category ?? row.category, nowIso(), id);
      replaceProductRelations(db, id, viewer.id, data);
      audit(req, 'market.product.update', 'market_product', id, { title: data.title, priceFen: data.priceFen });
    });
    res.json({ product: mapProduct(db, activeProduct(db, id), { detail: true, viewer }) });
  });

  router.post('/products/:id/complete-handoff', writeLimit, (req, res) => {
    const db = getDb();
    const id = idFrom(req.params.id);
    const viewer = req.auth.user;
    transaction(db, () => {
      const row = activeProduct(db, id);
      assertCanEdit(row, viewer);
      assert(row.visibility === 'public', 409, 'PRODUCT_STATE', '只有公开且可交易的商品可以标记线下交接完成。');
      const now = nowIso();
      db.prepare('UPDATE market_products SET handoff_completed_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
      audit(req, 'market.product.complete_handoff', 'market_product', id);
    });
    res.json({ product: mapProduct(db, activeProduct(db, id), { detail: true, viewer }) });
  });

  router.delete('/products/:id', writeLimit, (req, res) => {
    const db = getDb();
    const id = idFrom(req.params.id);
    transaction(db, () => {
      const row = activeProduct(db, id);
      assert(row?.seller_id === req.auth.user.id, 404, 'PRODUCT_NOT_FOUND', '商品不存在或不可删除。');
      assert(!row.sale_status || ['settled', 'refunded'].includes(row.sale_status), 409, 'PRODUCT_LOCKED', '交易尚未结束，暂不可删除。');
      const now = nowIso();
      db.prepare('UPDATE market_products SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
      db.prepare("UPDATE market_restore_appeals SET status = 'rejected', reason = '商品已删除。', decided_at = ? WHERE product_id = ? AND status = 'pending'").run(now, id);
      audit(req, 'market.product.delete', 'market_product', id);
    });
    res.json({ ok: true });
  });

  router.get('/providers', (_req, res) => res.json({ items: Object.entries(DEMO_PROVIDERS).map(([id, provider]) => ({ id, label: provider.label, demo: true })) }));
  router.post('/orders', requireActive, writeLimit, (req, res) => {
    const db = getDb();
    const id = idFrom(req.body?.productId);
    const viewer = req.auth.user;
    const provider = req.body?.provider;
    assert(typeof provider === 'string' && Object.hasOwn(DEMO_PROVIDERS, provider), 400, 'INVALID_PROVIDER', '请选择微信或支付宝模拟付款。');
    const orderId = transaction(db, () => {
      const product = activeProduct(db, id);
      assert(product?.visibility === 'public' && product.seller_status !== 'banned', 404, 'PRODUCT_NOT_FOUND', '商品不存在或不可购买。');
      assert(product.seller_id !== viewer.id, 403, 'SELF_PURCHASE', '不能购买自己的商品。');
      assert(!product.sale_status && !product.handoff_completed_at, 409, 'PRODUCT_SOLD', '该商品已被拍下或已完成线下交接。');
      assert(req.body.priceFen === product.price_fen, 409, 'PRICE_CHANGED', '商品价格已更新，请刷新页面后重新确认。');
      const stamp = Date.now();
      const now = new Date(stamp).toISOString();
      const settleAt = new Date(stamp + SETTLEMENT_WINDOW).toISOString();
      const amount = DEMO_PROVIDERS[provider].simulate(product.price_fen);
      const result = db.prepare(`INSERT INTO market_orders (product_id, buyer_id, seller_id, product_title,
        price_fen, provider, status, paid_at, settle_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'held', ?, ?, ?)`)
        .run(id, viewer.id, product.seller_id, product.title, amount, provider, now, settleAt, now);
      const newId = Number(result.lastInsertRowid);
      notice(notify, db, product.seller_id, '有同学拍下了你的商品', `「${product.title}」已模拟付款。请保存物品状况、交付照片或签收记录等证据，注意遮盖个人信息。`, orderHref(newId));
      notice(notify, db, viewer.id, '模拟付款成功', `收到「${product.title}」后请确认收货。15 天内如未收货，请在订单中反馈。`, orderHref(newId));
      audit(req, 'market.order.pay', 'market_order', newId, { productId: id, provider, priceFen: amount, demo: true });
      return newId;
    });
    res.status(201).json({ order: mapOrder(db, orderById(db, orderId), viewer) });
  });

  router.get('/orders', (req, res) => {
    const db = getDb();
    settleMarketOrders(db, { notify });
    const viewer = req.auth.user;
    const before = req.query.before ? idFrom(req.query.before) : null;
    const rows = db.prepare(`${ORDER_SELECT} WHERE (o.buyer_id = ? OR o.seller_id = ?) AND (? IS NULL OR o.id < ?)
      ORDER BY o.id DESC LIMIT 25`).all(viewer.id, viewer.id, before, before);
    res.json({ items: rows.slice(0, 24).map((row) => mapOrder(db, row, viewer)), next: rows.length > 24 ? rows[23].id : null });
  });

  router.get('/orders/:id', (req, res) => {
    const db = getDb();
    settleMarketOrders(db, { notify });
    const viewer = req.auth.user;
    const row = orderById(db, idFrom(req.params.id));
    assert(row && [row.buyer_id, row.seller_id].includes(viewer.id), 404, 'ORDER_NOT_FOUND', '订单不存在。');
    res.json({ order: mapOrder(db, row, viewer) });
  });

  router.post('/orders/:id/action', writeLimit, (req, res) => {
    const db = getDb();
    const id = idFrom(req.params.id);
    const viewer = req.auth.user;
    const { action, body, imageIds: ids } = req.body || {};
    settleMarketOrders(db, { notify });
    transaction(db, () => {
      const stamp = nowIso();
      const row = orderById(db, id);
      assert(row && [row.buyer_id, row.seller_id].includes(viewer.id), 404, 'ORDER_NOT_FOUND', '订单不存在。');
      if (action === 'evidence') {
        assert(row.seller_id === viewer.id, 403, 'FORBIDDEN', '只有卖家可以提交申诉和交付证据。');
        assert(['nonreceipt', 'disputed'].includes(row.status) && !row.seller_evidence_at, 409, 'ORDER_STATE', '当前订单无法提交申诉或已经提交。');
        const deadline = appealDeadline(row);
        assert(deadline, 409, 'APPEAL_DEADLINE_UNKNOWN', '此旧订单缺少未收货反馈时间，无法验证申诉期限。请联系管理员。');
        assert(stamp < deadline, 409, 'APPEAL_EXPIRED', '买家反馈未收到货已满 10 天，卖家申诉期限已过。');
        const evidence = text(body, 1, 5000, '申诉说明');
        const attach = db.prepare(`INSERT INTO market_order_evidence (order_id, upload_id, position)
          SELECT ?, id, ? FROM uploads WHERE id = ? AND owner_id = ? AND purpose = 'market_evidence'
          AND NOT EXISTS (SELECT 1 FROM market_order_evidence WHERE upload_id = uploads.id)`);
        imageIds(ids, 5).forEach((image, position) => {
          assert(attach.run(id, position, image, viewer.id).changes, 400, 'INVALID_IMAGES', '证据图片无效，请重新上传。');
        });
        db.prepare("UPDATE market_orders SET status = 'disputed', seller_evidence_md = ?, seller_evidence_at = ?, updated_at = ? WHERE id = ?").run(evidence, stamp, stamp, id);
        notice(notify, db, row.buyer_id, '卖家已提交申诉与交付证据', '订单正在等待管理员审核，请留意处理结果。', orderHref(id));
      } else {
        assert(row.buyer_id === viewer.id, 403, 'FORBIDDEN', '此操作仅限买家。');
        assert(row.status !== 'held' || row.settle_at > stamp, 409, 'ORDER_STATE', '此订单已过确认期限，请刷新查看结果。');
        if (action === 'receive') {
          assert(['held', 'nonreceipt', 'disputed'].includes(row.status), 409, 'ORDER_STATE', '当前订单无法确认收货。');
          db.prepare("UPDATE market_orders SET status = 'settled', resolution = 'buyer', updated_at = ? WHERE id = ?").run(stamp, id);
          notice(notify, db, row.seller_id, '买家已确认收货', `「${row.product_title}」已标记为模拟结算。`, orderHref(id));
        } else if (action === 'nonreceipt') {
          assert(row.status === 'held', 409, 'ORDER_STATE', '当前订单无法报告未收到货。');
          db.prepare("UPDATE market_orders SET status = 'nonreceipt', nonreceipt_at = ?, updated_at = ? WHERE id = ?").run(stamp, stamp, id);
          notice(notify, db, row.seller_id, '买家反馈未收到货', `「${row.product_title}」已暂停模拟结算。请从买家反馈起 10 天内在订单中提交申诉和至少一张交付证据。`, orderHref(id));
        } else {
          assert(false, 400, 'INVALID_ACTION', '订单操作无效。');
        }
      }
      audit(req, `market.order.${action}`, 'market_order', id);
    });
    res.json({ order: mapOrder(db, orderById(db, id), viewer) });
  });

  router.post('/products/:id/restore-appeals', writeLimit, (req, res) => {
    const db = getDb();
    const id = idFrom(req.params.id);
    const body = text(req.body?.body, 1, 5000, '恢复公开申请');
    const appealId = transaction(db, () => {
      const row = activeProduct(db, id);
      assert(row?.seller_id === req.auth.user.id, 404, 'PRODUCT_NOT_FOUND', '商品不存在。');
      assert(row.visibility === 'private' && row.moderation_reason, 409, 'NOT_MODERATED', '只有被管理员设为仅自己可见的商品可以申请恢复。');
      assert(!db.prepare("SELECT 1 FROM market_restore_appeals WHERE product_id = ? AND status = 'pending'").get(id), 409, 'APPEAL_PENDING', '已有待审核的申请。');
      const result = db.prepare("INSERT INTO market_restore_appeals (product_id, author_id, body_md, status, created_at) VALUES (?, ?, ?, 'pending', ?)").run(id, row.seller_id, body, nowIso());
      audit(req, 'market.product.appeal', 'market_product', id);
      return Number(result.lastInsertRowid);
    });
    res.status(201).json({ id: appealId });
  });

  router.patch('/admin/products/:id', requireAdmin, (req, res) => {
    const db = getDb();
    const id = idFrom(req.params.id);
    const { visibility } = req.body || {};
    assert(['public', 'private'].includes(visibility), 400, 'INVALID_VISIBILITY', '商品可见性无效。');
    const reason = visibility === 'private' ? text(req.body?.reason, 1, 1000, '处理理由') : null;
    const viewer = req.auth.user;
    transaction(db, () => {
      const row = activeProduct(db, id);
      assert(row, 404, 'PRODUCT_NOT_FOUND', '商品不存在。');
      const now = nowIso();
      db.prepare('UPDATE market_products SET visibility = ?, moderation_reason = ?, updated_at = ? WHERE id = ?').run(visibility, reason, now, id);
      if (visibility === 'public') db.prepare(`UPDATE market_restore_appeals SET status = 'approved', reviewer_id = ?, decided_at = ?
        WHERE product_id = ? AND status = 'pending'`).run(viewer.id, now, id);
      notice(notify, db, row.seller_id, '商品可见性已调整', `「${row.title}」${reason ? `已设为仅自己可见：${reason}` : '已设为公开可见。'}`, productHref(id));
      audit(req, 'market.product.moderate', 'market_product', id, { visibility, reason });
    });
    res.json({ product: mapProduct(db, activeProduct(db, id), { detail: true, viewer }) });
  });

  router.get('/admin/queue', requireAdmin, (req, res) => {
    const db = getDb();
    const done = req.query.done === '1';
    const before = req.query.before ? idFrom(req.query.before) : null;
    const kind = req.query.kind === 'appeals' ? 'appeals' : 'orders';
    if (kind === 'orders') {
      const rows = db.prepare(`${ORDER_SELECT} WHERE (? IS NULL OR o.id < ?) AND ${done ? "o.resolution IN ('admin_received','admin_not_received')" : "o.status = 'disputed'"} ORDER BY o.id DESC LIMIT 25`).all(before, before);
      return res.json({ items: rows.slice(0, 24).map((row) => mapOrder(db, row, req.auth.user)), next: rows.length > 24 ? rows[23].id : null });
    }
    const rows = db.prepare(`SELECT a.id, a.product_id AS productId, a.body_md AS body, a.status, a.reason,
      p.title, u.nickname AS authorName, a.created_at AS createdAt FROM market_restore_appeals a
      JOIN market_products p ON p.id = a.product_id JOIN users u ON u.id = a.author_id
      WHERE (? IS NULL OR a.id < ?) AND a.status ${done ? '<>' : '='} 'pending' ORDER BY a.id DESC LIMIT 25`).all(before, before);
    res.json({ items: rows.slice(0, 24), next: rows.length > 24 ? rows[23].id : null });
  });

  router.patch('/admin/orders/:id', requireAdmin, (req, res) => {
    const db = getDb();
    const id = idFrom(req.params.id);
    const { decision } = req.body || {};
    assert(['received', 'not_received'].includes(decision), 400, 'INVALID_DECISION', '请选择确认签收或未收到货。');
    const reason = text(req.body?.reason, 1, 1000, '处理理由');
    const viewer = req.auth.user;
    transaction(db, () => {
      const row = orderById(db, id);
      assert(row?.status === 'disputed', 409, 'ORDER_STATE', '订单不在待审核状态。');
      assert(![row.buyer_id, row.seller_id].includes(viewer.id), 403, 'FORBIDDEN', '请由未参与该订单的管理员处理。');
      const received = decision === 'received';
      assert(!received || row.seller_evidence_at, 409, 'EVIDENCE_REQUIRED', '卖家提交交付证据后才能确认签收。');
      db.prepare('UPDATE market_orders SET status = ?, resolution = ?, decision_reason = ?, decided_by = ?, updated_at = ? WHERE id = ?')
        .run(received ? 'settled' : 'refunded', `admin_${decision}`, reason, viewer.id, nowIso(), id);
      for (const userId of [row.seller_id, row.buyer_id]) notice(notify, db, userId, '订单申诉已处理',
        `「${row.product_title}」${received ? '确认签收，已模拟结算' : '判定未收到货，已模拟退款'}。理由：${reason}`, orderHref(id));
      audit(req, 'market.order.resolve', 'market_order', id, { decision, reason });
    });
    res.json({ order: mapOrder(db, orderById(db, id), viewer) });
  });

  router.patch('/admin/restore-appeals/:id', requireAdmin, (req, res) => {
    const db = getDb();
    const id = idFrom(req.params.id);
    const { decision } = req.body || {};
    assert(['approved', 'rejected'].includes(decision), 400, 'INVALID_DECISION', '请选择同意或驳回。');
    const reason = decision === 'rejected' || req.body?.reason ? text(req.body?.reason, 1, 1000, '处理理由') : null;
    const viewer = req.auth.user;
    transaction(db, () => {
      const appeal = db.prepare('SELECT * FROM market_restore_appeals WHERE id = ?').get(id);
      assert(appeal?.status === 'pending', 409, 'APPEAL_STATE', '该申请不在待审核状态。');
      const row = activeProduct(db, appeal.product_id);
      assert(row && row.visibility === 'private' && row.moderation_reason, 409, 'PRODUCT_STATE', '商品当前无需恢复公开。');
      const now = nowIso();
      db.prepare('UPDATE market_restore_appeals SET status = ?, reason = ?, reviewer_id = ?, decided_at = ? WHERE id = ?')
        .run(decision, reason, viewer.id, now, id);
      if (decision === 'approved') db.prepare("UPDATE market_products SET visibility = 'public', moderation_reason = NULL, updated_at = ? WHERE id = ?").run(now, row.id);
      notice(notify, db, row.seller_id, '商品申诉已处理', `「${row.title}」${decision === 'approved' ? '已恢复公开。' : `未恢复公开。理由：${reason}`}`, productHref(row.id));
      audit(req, 'market.product.appeal.resolve', 'market_product', row.id, { decision, reason });
    });
    res.json({ ok: true });
  });
  return router;
}
