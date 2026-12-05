import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlP4AAAAASUVORK5CYII=', 'base64');

test('marketplace validates private media, restores listings and resolves simulated orders', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bnds-market-'));
  process.env.NODE_ENV = 'test';
  process.env.DATA_DIR = dataDir;
  process.env.UPLOAD_DIR = path.join(dataDir, 'uploads');
  process.env.DB_PATH = path.join(dataDir, 'market.db');
  const { initDatabase, closeDatabase } = await import('../src/db.js');
  const { createApp } = await import('../src/app.js');
  const { config } = await import('../src/config.js');
  const { addDays, nowIso, randomToken, sha256 } = await import('../src/utils.js');
  const { purgeMarketAccount, settleMarketOrders } = await import('../src/market.js');
  const { notify } = await import('../src/social.js');
  const db = initDatabase();
  const server = createApp().listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    closeDatabase();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const now = nowIso();
  function actor(name, role = 'user') {
    db.prepare('INSERT INTO students VALUES (?, ?, ?)').run(name, name, now);
    const id = Number(db.prepare(`INSERT INTO users (student_id, real_name, nickname, password_hash, role, created_at)
      VALUES (?, ?, ?, 'unused', ?, ?)`).run(name, name, name, role, now).lastInsertRowid);
    const token = randomToken();
    const csrf = randomToken();
    db.prepare('INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(token), id, csrf, now, addDays(1));
    return { id, headers: { cookie: `${config.cookieName}=${token}`, 'x-csrf-token': csrf } };
  }
  const buyer = actor('buyer'); const seller = actor('seller'); const peer = actor('peer'); const admin = actor('reviewer', 'admin');
  const base = `http://127.0.0.1:${server.address().port}/api`;
  function request(viewer, href, method = 'GET', body) {
    if (body instanceof FormData) return fetch(`${base}${href}`, { method, headers: viewer.headers, body });
    return fetch(`${base}${href}`, { method, headers: { ...viewer?.headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  }
  async function result(viewer, href, wanted = 200, method, body) {
    const response = await request(viewer, href, method, body);
    const json = await response.json();
    assert.equal(response.status, wanted, `${method ?? 'GET'} ${href}: ${JSON.stringify(json)}`);
    return json;
  }
  async function upload(viewer, purpose) {
    const form = new FormData();
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'pixel.png');
    return (await result(viewer, `/uploads?purpose=${purpose}`, 201, 'POST', form)).id;
  }
  const market = '/market';
  const catalog = `${market}/products`;
  const orders = `${market}/orders`;
  const payload = (imageIds, visibility = 'public') => ({ title: '二手计算器', body: '**附盒**', priceFen: 2400, visibility, imageIds, tags: ['器材'] });
  await result(undefined, catalog, 401);
  await result(seller, catalog, 400, 'POST', payload([]));
  const first = await upload(seller, 'market_product');
  const secondPhoto = await upload(seller, 'market_product');
  await result(peer, catalog, 400, 'POST', payload([first]));
  await result(seller, catalog, 400, 'POST', { ...payload([first]), category: '未知分类' });
  const { product } = await result(seller, catalog, 201, 'POST', { ...payload([first, secondPhoto], 'private'), tags: ['器材', '含,逗号'] });
  assert.equal(product.category, '其他');
  assert.equal(product.canEdit, true);
  const listing = `${catalog}/${product.id}`;
  assert.equal((await request(buyer, `/files/${first}`)).status, 404);
  await result(buyer, listing, 404);
  assert.equal((await result(seller, `${catalog}?mine=1`)).items[0].imageIds[0], first);
  assert.equal((await result(seller, `${catalog}?mine=1&available=1`)).items.length, 0);
  const saved = (await result(seller, listing)).product;
  for (const key of ['title', 'body', 'priceFen', 'visibility', 'tags', 'category', 'imageIds']) assert.deepEqual(saved[key], product[key], key);
  await result(peer, listing, 404, 'PATCH', payload([first]));
  await result(seller, listing, 200, 'PATCH', { ...saved, visibility: 'public', category: '数码' });
  assert.equal((await request(buyer, `/files/${first}`)).status, 200);
  assert.equal((await result(buyer, listing)).product.canEdit, false);
  const filtered = `${catalog}?${new URLSearchParams({ tag: '器材', q: '计算', category: '数码', available: '1' })}`;
  assert.deepEqual((await result(buyer, filtered)).items.map(({ id }) => id), [product.id]);
  assert.equal((await result(seller, catalog)).items.length, 0);
  assert.equal((await result(seller, filtered)).items.length, 0);
  assert.deepEqual((await result(seller, `${catalog}?mine=1`)).items.map(({ id }) => id), [product.id]);
  assert.equal((await result(buyer, `${catalog}?${new URLSearchParams({ category: '文具' })}`)).items.length, 0);
  assert.equal((await result(buyer, `${catalog}?q=%25`)).items.length, 0);
  assert.equal((await result(buyer, `${catalog}?${new URLSearchParams({ q: '附盒' })}`)).items.length, 0);
  assert.deepEqual((await result(seller, listing)).product.imageIds, [first, secondPhoto]);
  db.prepare("UPDATE users SET status = 'muted' WHERE id = ?").run(seller.id);
  const muted = (await result(seller, listing)).product;
  assert.match(muted.editReason, /禁言/);
  assert.equal(muted.canEdit, false);
  await result(seller, listing, 403, 'PATCH', saved);
  db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(seller.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tags').get().count, 0);
  await result(admin, `${market}/admin/products/${product.id}`, 200, 'PATCH', { visibility: 'private', reason: '需补充确认' });
  const moderated = (await result(seller, listing)).product;
  assert.equal(moderated.canEdit, true);
  assert.match(moderated.visibilityEditReason, /申诉/);
  await result(seller, listing, 403, 'PATCH', payload([first]));
  await result(seller, listing, 200, 'PATCH', { ...moderated, body: '**附盒** 已补充' });
  const rejected = await result(seller, `${listing}/restore-appeals`, 201, 'POST', { body: '希望恢复商品' });
  await result(admin, `${market}/admin/restore-appeals/${rejected.id}`, 200, 'PATCH', { decision: 'rejected', reason: '信息不完整' });
  const approved = await result(seller, `${listing}/restore-appeals`, 201, 'POST', { body: '已补充商品信息' });
  await result(admin, `${market}/admin/restore-appeals/${approved.id}`, 200, 'PATCH', { decision: 'approved' });
  assert.ok((await result(seller, '/notifications')).items.some(({ title }) => title === '商品申诉已处理'));
  assert.equal((await result(buyer, listing)).product.visibility, 'public');

  const payment = (provider, priceFen = 2400, productId = product.id) => ({ productId, priceFen, provider });
  await result(seller, orders, 403, 'POST', payment('wechat'));
  await result(buyer, orders, 409, 'POST', payment('wechat', 100));
  const { order } = await result(buyer, orders, 201, 'POST', payment('wechat'));
  assert.equal(order.status, 'held');
  assert.equal(order.buyerOutcome, null);
  assert.equal(order.appealDeadline, null);
  for (const viewer of [buyer, seller, peer, admin]) {
    assert.equal((await result(viewer, catalog)).items.length, 0);
    assert.equal((await result(viewer, filtered)).items.length, 0);
  }
  await result(peer, listing, 404);
  assert.equal((await request(peer, `/files/${first}`)).status, 404);
  assert.equal((await request(buyer, `/files/${first}`)).status, 200);
  assert.equal((await result(buyer, listing)).product.saleStatus, 'held');
  assert.equal((await result(admin, listing)).product.saleStatus, 'held');
  const paidDm = await result(buyer, `/social/messages/${seller.id}`, 201, 'POST', { productId: product.id, body: '已付款，约时间交接。' });
  assert.deepEqual(paidDm.item.product, { id: product.id, title: product.title });
  await result(peer, `/social/messages/${seller.id}`, 404, 'POST', { productId: product.id, body: '此商品还有吗？' });
  assert.equal((await result(seller, `${catalog}?mine=1`)).items[0].saleStatus, 'held');
  for (const viewer of [buyer, seller]) {
    assert.equal((await result(viewer, orders)).items[0].id, order.id);
    assert.equal((await result(viewer, `${orders}/${order.id}`)).order.id, order.id);
  }
  const inOrder = (await result(seller, listing)).product;
  assert.equal(inOrder.canEdit, false);
  assert.match(inOrder.editReason, /进行中/);
  await result(seller, listing, 409, 'PATCH', saved);
  await result(seller, `${listing}/complete-handoff`, 409, 'POST', {});
  assert.equal(Date.parse(order.settleAt) - Date.parse(order.paidAt), 15 * 24 * 60 * 60 * 1000);
  await result(peer, orders, 409, 'POST', payment('alipay'));
  await result(peer, `${orders}/${order.id}`, 404);
  assert.ok((await result(seller, '/notifications')).items.some(({ body }) => body.includes('证据')));
  const action = `${orders}/${order.id}/action`;
  // Make payment nine days earlier to prove the seller's deadline starts at the report, not payment.
  const tenDays = 10 * 24 * 60 * 60 * 1000;
  db.prepare('UPDATE market_orders SET paid_at = ? WHERE id = ?').run(new Date(Date.now() - 9 * 86400000).toISOString(), order.id);
  const reported = (await result(buyer, action, 200, 'POST', { action: 'nonreceipt' })).order;
  assert.equal(reported.buyerOutcome, 'not_received');
  assert.equal(Date.parse(reported.appealDeadline) - Date.parse(reported.updatedAt), tenDays);
  assert.equal((await result(seller, `${catalog}?mine=1`)).items[0].saleBuyerOutcome, 'not_received');
  assert.equal(settleMarketOrders(db, { now: addDays(20), notify }), 0);
  await result(buyer, action, 403, 'POST', { action: 'evidence', body: '买家不能提交交付证据', imageIds: [] });
  const decision = `${market}/admin/orders/${order.id}`;
  await result(admin, decision, 409, 'PATCH', { decision: 'received', reason: '证据不足' });
  await result(seller, action, 400, 'POST', { action: 'evidence', body: '送达照片', imageIds: [] });
  const evidence = await upload(seller, 'market_evidence');
  const appealed = await result(seller, action, 200, 'POST', { action: 'evidence', body: '**交付照片**', imageIds: [evidence] });
  assert.equal(appealed.order.status, 'disputed');
  assert.equal(appealed.order.buyerOutcome, 'not_received');
  assert.equal(appealed.order.appealDeadline, reported.appealDeadline);
  assert.equal(appealed.order.evidenceSubmitted, true);
  assert.equal((await request(admin, `/files/${evidence}`)).status, 200);
  assert.equal((await request(buyer, `/files/${evidence}`)).status, 404);
  assert.equal((await result(buyer, `${orders}/${order.id}`)).order.evidenceBody, null);
  assert.equal((await result(admin, `${market}/admin/queue`)).items[0].evidenceBody, '**交付照片**');
  // A timely appeal remains reviewable even after the filing deadline.
  const setReportTime = db.prepare('UPDATE market_orders SET nonreceipt_at = ? WHERE id = ?');
  setReportTime.run(new Date(Date.now() - tenDays - 60_000).toISOString(), order.id);
  const refunded = (await result(admin, decision, 200, 'PATCH', { decision: 'not_received', reason: '无法确认交付' })).order;
  assert.equal(refunded.status, 'refunded');
  assert.equal(refunded.buyerOutcome, 'not_received');
  assert.equal(refunded.resolution, 'admin_not_received');
  assert.equal((await result(peer, catalog)).items.length, 0);
  await result(peer, listing, 404);
  await result(peer, orders, 409, 'POST', payment('alipay'));
  const archived = (await result(seller, `${catalog}?mine=1`)).items[0];
  assert.equal(archived.id, product.id);
  assert.equal(archived.saleStatus, 'refunded');
  assert.equal(archived.saleBuyerOutcome, 'not_received');
  assert.equal(archived.buyerAvailable, false);
  for (const viewer of [seller, buyer]) {
    assert.equal((await result(viewer, `${orders}/${order.id}`)).order.status, 'refunded');
    assert.ok((await result(viewer, '/notifications')).items.some(({ title }) => title === '订单申诉已处理'));
  }
  await result(admin, `${market}/admin/products/${product.id}`, 200, 'PATCH', { visibility: 'public' });
  assert.equal((await result(peer, catalog)).items.length, 0, 'moderation cannot relist a paid product');
  await result(seller, listing, 200, 'DELETE');
  assert.equal((await result(buyer, `${orders}/${order.id}`)).order.status, 'refunded');
  const timeoutProduct = (await result(seller, catalog, 201, 'POST', payload([await upload(seller, 'market_product')]))).product;
  const second = (await result(buyer, orders, 201, 'POST', payment('alipay', 2400, timeoutProduct.id))).order;
  assert.equal(settleMarketOrders(db, { now: second.settleAt, notify }), 1);
  assert.equal(settleMarketOrders(db, { now: second.settleAt, notify }), 0);
  const timedOut = (await result(buyer, `${orders}/${second.id}`)).order;
  assert.equal(timedOut.resolution, 'timeout');
  assert.equal(timedOut.buyerOutcome, null);
  assert.equal((await result(peer, catalog)).items.length, 0);
  const extra = (await result(seller, catalog, 201, 'POST', payload([await upload(seller, 'market_product')]))).product;
  const third = (await result(buyer, orders, 201, 'POST', payment('wechat', 2400, extra.id))).order;
  const thirdAction = `${orders}/${third.id}/action`;
  await result(buyer, thirdAction, 200, 'POST', { action: 'nonreceipt' });
  setReportTime.run(new Date(Date.now() - tenDays).toISOString(), third.id);
  const lateEvidence = await upload(seller, 'market_evidence');
  const expired = await result(seller, thirdAction, 409, 'POST', { action: 'evidence', body: '已送达', imageIds: [lateEvidence] });
  assert.equal(expired.error.code, 'APPEAL_EXPIRED');
  assert.equal((await result(seller, `${orders}/${third.id}`)).order.status, 'nonreceipt');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM market_order_evidence WHERE order_id = ?').get(third.id).count, 0);
  const received = (await result(buyer, thirdAction, 200, 'POST', { action: 'receive' })).order;
  assert.equal(received.status, 'settled');
  assert.equal(received.buyerOutcome, 'received');
  const sold = (await result(seller, `${catalog}/${extra.id}`)).product;
  assert.equal(sold.saleBuyerOutcome, 'received');
  assert.match(sold.editReason, /已售出/);

  const contested = (await result(seller, catalog, 201, 'POST', payload([await upload(seller, 'market_product')]))).product;
  const fourth = (await result(buyer, orders, 201, 'POST', payment('wechat', 2400, contested.id))).order;
  const fourthAction = `${orders}/${fourth.id}/action`;
  await result(buyer, fourthAction, 200, 'POST', { action: 'nonreceipt' });
  await result(seller, fourthAction, 200, 'POST', { action: 'evidence', body: '已送达', imageIds: [lateEvidence] });
  const ruled = (await result(admin, `${market}/admin/orders/${fourth.id}`, 200, 'PATCH', { decision: 'received', reason: '证据足以证明签收' })).order;
  assert.equal(ruled.status, 'settled');
  assert.equal(ruled.resolution, 'admin_received');
  assert.equal(ruled.buyerOutcome, 'not_received');
  assert.equal((await result(seller, `${catalog}/${contested.id}`)).product.saleResolution, 'admin_received');

  const offline = (await result(seller, catalog, 201, 'POST', { ...payload([await upload(seller, 'market_product')]), title: '数学教材', category: '教材' })).product;
  const offlineUrl = `${catalog}/${offline.id}`;
  const completedUrl = `${offlineUrl}/complete-handoff`;
  const offlineFilter = `${catalog}?${new URLSearchParams({ q: '数学', category: '教材', available: '1' })}`;
  assert.equal((await result(buyer, offlineFilter)).items.length, 1);
  assert.equal(offline.canCompleteHandoff, true);
  await result(buyer, completedUrl, 404, 'POST', {});
  const dm = await result(buyer, `/social/messages/${seller.id}`, 201, 'POST', { productId: offline.id, body: '可以在校内当面交接吗？' });
  assert.deepEqual(dm.item.product, { id: offline.id, title: offline.title });
  const completed = (await result(seller, completedUrl, 200, 'POST', {})).product;
  assert.equal(completed.handoffCompleted, true);
  assert.equal(completed.buyerAvailable, false);
  assert.equal(completed.canEdit, false);
  assert.match(completed.editReason, /线下交接/);
  assert.equal((await result(buyer, offlineFilter)).items.length, 0);
  assert.equal((await result(buyer, offlineUrl)).product.handoffCompleted, true);
  assert.deepEqual((await result(seller, `/social/messages/${buyer.id}?productId=${offline.id}`)).context, dm.item.product);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM market_orders WHERE product_id = ?').get(offline.id).count, 0);
  await result(seller, completedUrl, 409, 'POST', {});
  await result(buyer, orders, 409, 'POST', payment('wechat', 2400, offline.id));

  db.exec('BEGIN IMMEDIATE');
  purgeMarketAccount(db, seller.id);
  db.prepare('DELETE FROM uploads WHERE owner_id = ?').run(seller.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(seller.id);
  db.exec('COMMIT');
  assert.equal((await result(buyer, orders)).items.length, 0);
  assert.ok(db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'market.order.pay'").get().count >= 3);
});

test('market schema upgrades existing listings and recovers the original nonreceipt time', async (t) => {
  const { initMarket } = await import('../src/market.js');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE market_products (
    id INTEGER PRIMARY KEY, seller_id INTEGER NOT NULL, title TEXT NOT NULL, body_md TEXT NOT NULL,
    price_fen INTEGER NOT NULL, visibility TEXT NOT NULL, moderation_reason TEXT, deleted_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  ); INSERT INTO market_products VALUES (1, 2, '旧商品', '**商品介绍**', 2400, 'private', NULL, NULL, 'old', 'old');
  CREATE TABLE market_orders (
    id INTEGER PRIMARY KEY, product_id INTEGER, buyer_id INTEGER, seller_id INTEGER, status TEXT,
    settle_at TEXT, updated_at TEXT, resolution TEXT
  );
  INSERT INTO market_orders VALUES
    (1, 1, 3, 2, 'nonreceipt', '2026-11-20T00:00:00.000Z', '2026-11-06T00:00:00.000Z', NULL),
    (2, 2, 3, 2, 'disputed', '2026-11-20T00:00:00.000Z', '2026-11-08T00:00:00.000Z', NULL),
    (3, 3, 3, 2, 'disputed', '2026-11-20T00:00:00.000Z', '2026-11-09T00:00:00.000Z', NULL),
    (4, 4, 3, 2, 'settled', '2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z', 'timeout');
  CREATE TABLE audit_logs (target_id TEXT, actor_user_id INTEGER, action TEXT, target_type TEXT, created_at TEXT);
  INSERT INTO audit_logs VALUES
    ('2', 3, 'market.order.nonreceipt', 'market_order', '2026-11-06T00:00:00.000Z'),
    ('2', 3, 'market.order.dispute', 'market_order', '2026-11-08T00:00:00.000Z'),
    ('3', 2, 'market.order.nonreceipt', 'market_order', '2026-11-07T00:00:00.000Z');`);
  initMarket(db);
  initMarket(db);
  assert.deepEqual(db.prepare('SELECT nonreceipt_at FROM market_orders ORDER BY id').all().map((row) => row.nonreceipt_at), [
    '2026-11-06T00:00:00.000Z', '2026-11-06T00:00:00.000Z', null, null,
  ]);
  const existing = db.prepare('SELECT title, body_md, price_fen, visibility, category, handoff_completed_at FROM market_products WHERE id = 1').get();
  assert.deepEqual({ ...existing }, { title: '旧商品', body_md: '**商品介绍**', price_fen: 2400, visibility: 'private', category: '其他', handoff_completed_at: null });
});
