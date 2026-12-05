import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('social actions, private messages, notifications and liked titles', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bnds-social-'));
  process.env.NODE_ENV = 'test';
  process.env.DATA_DIR = dataDir;
  process.env.UPLOAD_DIR = path.join(dataDir, 'uploads');
  process.env.DB_PATH = path.join(dataDir, 'social.db');
  const { initDatabase, closeDatabase } = await import('../src/db.js');
  const { createApp } = await import('../src/app.js');
  const { config } = await import('../src/config.js');
  const { addDays, nowIso, randomToken, sha256 } = await import('../src/utils.js');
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
  function makeUser(name) {
    db.prepare('INSERT INTO students VALUES (?, ?, ?)').run(name, name, now);
    const id = Number(db.prepare(`INSERT INTO users (student_id, real_name, nickname, password_hash, created_at)
      VALUES (?, ?, ?, 'unused', ?)`).run(name, name, name, now).lastInsertRowid);
    const token = randomToken();
    const csrf = randomToken();
    db.prepare('INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(token), id, csrf, now, addDays(1));
    return { id, headers: { cookie: `${config.cookieName}=${token}`, 'x-csrf-token': csrf } };
  }
  const buyer = makeUser('buyer');
  const seller = makeUser('seller');
  const other = makeUser('other');
  const request = (viewer, href, body, method = 'POST') => fetch(`http://127.0.0.1:${server.address().port}${href}`, {
    method: body === undefined ? 'GET' : method,
    headers: { ...viewer?.headers, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const get = async (viewer, href) => {
    const response = await request(viewer, href);
    assert.equal(response.status, 200);
    return response.json();
  };
  const relationship = (viewer, peer, action) => request(viewer, `/api/social/users/${peer.id}/relationship`, { action });
  const thread = (who) => `/api/social/messages/${who.id}`;
  await t.test('recipient search returns only eligible public contacts', async () => {
    const searchHref = (q) => `/api/social/recipients/search?q=${encodeURIComponent(q)}`;
    const search = async (viewer, q) => (await get(viewer, searchHref(q))).items;
    const updateUser = db.prepare('UPDATE users SET nickname = ?, status = ? WHERE id = ?');
    const banned = makeUser('discover-banned');
    const literal = makeUser('discover-symbols');
    updateUser.run('查找同学', 'banned', banned.id);
    updateUser.run('查找%_同学', 'active', literal.id);
    assert.equal((await request(undefined, searchHref('sell'))).status, 401);
    assert.equal((await request(buyer, searchHref(' '))).status, 400);
    assert.equal((await request(buyer, searchHref('a'.repeat(65)))).status, 400);
    assert.equal((await request(buyer, '/api/social/recipients/search?q=sell&q=other')).status, 400);
    assert.equal((await request(buyer, searchHref('sell'))).headers.get('cache-control'), 'no-store');
    const contacts = await search(buyer, ' SeLl ');
    assert.deepEqual(contacts, [{ id: seller.id, nickname: 'seller', avatarSeed: '', avatarId: null }]);
    const numericNickname = makeUser('discover-numeric');
    updateUser.run(`00${seller.id}`, 'active', numericNickname.id);
    assert.deepEqual((await search(buyer, `00${seller.id}`)).map(({ id }) => id), [seller.id, numericNickname.id]);
    assert.deepEqual(await search(buyer, 'buyer'), []);
    assert.deepEqual(await search(buyer, String(buyer.id)), []);
    assert.deepEqual(await search(buyer, String(banned.id)), []);
    assert.deepEqual((await search(buyer, '查找')).map(({ id }) => id), [literal.id]);
    assert.deepEqual((await search(buyer, '%_')).map(({ id }) => id), [literal.id]);
    assert.deepEqual(await search(buyer, '_%'), []);
    assert.equal((await relationship(seller, buyer, 'block')).status, 200);
    assert.deepEqual(await search(buyer, 'seller'), []);
    assert.deepEqual((await search(buyer, `00${seller.id}`)).map(({ id }) => id), [numericNickname.id]);
    assert.deepEqual(await search(seller, 'buyer'), []);
    assert.equal((await relationship(seller, buyer, 'unblock')).status, 200);
    assert.deepEqual(await search(buyer, 'seller'), contacts);
    assert.deepEqual((await get(buyer, '/api/social/contacts')).items, []);
    assert.deepEqual((await get(buyer, `/api/social/messages/${contacts[0].id}`)).items, []);
    for (let i = 0; i < 12; i += 1) makeUser(`cap-recipient-${i}`);
    assert.equal((await search(buyer, 'cap-recipient')).length, 10);
  });
  assert.equal((await relationship(buyer, seller, 'request')).status, 200);
  assert.equal((await get(seller, `/api/users/${buyer.id}`)).user.relationship, 'incoming');
  assert.equal((await relationship(buyer, seller, 'accept')).status, 409);
  assert.equal((await relationship(seller, buyer, 'accept')).status, 200);
  assert.equal((await get(buyer, `/api/users/${seller.id}`)).user.relationship, 'friends');
  const product = Number(db.prepare(`INSERT INTO market_products (seller_id, title, body_md, price_fen, visibility, created_at, updated_at)
    VALUES (?, '示例商品', '介绍', 100, 'public', ?, ?)`).run(seller.id, now, now).lastInsertRowid);
  assert.equal((await request(buyer, thread(other), { body: '错误收件人', productId: product })).status, 404);
  assert.equal((await request(buyer, thread(seller), { body: '普通消息' })).status, 201);
  assert.equal((await request(buyer, thread(seller), { body: '商品消息', productId: product })).status, 201);
  const dmUnread = '/api/social/messages/unread';
  const hasUnread = async (viewer) => (await get(viewer, dmUnread)).unread;
  const read = async (viewer, peer, throughId) => request(viewer, `${thread(peer)}/read`, { throughId });
  assert.equal(await hasUnread(buyer), false);
  assert.equal(await hasUnread(seller), true);
  assert.equal(await hasUnread(other), false);
  assert.equal((await request(undefined, dmUnread)).status, 401);
  assert.equal((await get(seller, '/api/social/contacts')).items[0].unread, true);
  const history = await get(seller, thread(buyer));
  assert.deepEqual(history.items.map(({ body, product }) => [body, product]), [
    ['普通消息', null], ['商品消息', { id: product, title: '示例商品' }],
  ]);
  const [first, latest] = history.items;
  assert.equal(history.unreadThroughId, latest.id);
  const older = await get(seller, `${thread(buyer)}?before=${latest.id}`);
  assert.equal(older.unreadThroughId, null);
  assert.equal(await hasUnread(seller), true); // Reading history is not an acknowledgement.
  assert.deepEqual((await get(other, thread(buyer))).items, []);
  assert.equal((await request(undefined, thread(seller))).status, 401);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'dm.send'").get().n, 2);
  assert.ok(db.prepare("SELECT detail FROM audit_logs WHERE action = 'dm.send'").all().every(({ detail }) => !detail.includes('消息')));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notifications').get().n, 2); // Only friend request and acceptance.
  const legacyNotice = db.prepare(`INSERT INTO notifications (user_id, title, body, href, created_at)
    VALUES (?, '收到私信', 'buyer 发来了一条私信。', ?, ?)`).run(seller.id, `/messages?userId=${buyer.id}`, now).lastInsertRowid;
  const notices = await get(seller, '/api/notifications');
  assert.deepEqual(notices.items.map(({ title }) => title), ['好友请求']);
  assert.equal(notices.unread, 1);
  assert.equal((await request(other, '/api/notifications/read', { id: notices.items[0].id })).status, 200);
  assert.equal((await get(seller, '/api/notifications/unread')).unread, 1);
  assert.equal((await request(seller, '/api/notifications/read', { all: true })).status, 200);
  assert.equal((await get(seller, '/api/notifications/unread')).unread, 0);
  assert.equal(db.prepare('SELECT read_at FROM notifications WHERE id = ?').get(legacyNotice).read_at, null);
  assert.equal(await hasUnread(seller), true);
  assert.equal((await read(other, buyer, latest.id)).status, 404);
  assert.equal((await read(buyer, seller, latest.id)).status, 404);
  assert.equal((await read(seller, buyer, 0)).status, 400);
  assert.deepEqual(await (await read(seller, buyer, first.id)).json(), { changed: true });
  assert.equal(await hasUnread(seller), true); // A newer incoming message is not cleared.
  const fromOther = await (await request(other, thread(seller), { body: '第二段会话' })).json();
  assert.deepEqual(await (await read(seller, buyer, latest.id)).json(), { changed: true });
  assert.deepEqual(await (await read(seller, buyer, latest.id)).json(), { changed: false });
  assert.equal((await get(seller, '/api/social/contacts')).items.find(({ id }) => id === buyer.id).unread, false);
  assert.equal(await hasUnread(seller), true); // A different conversation remains unread.
  assert.deepEqual(await (await read(seller, other, fromOther.item.id)).json(), { changed: true });
  assert.equal(await hasUnread(seller), false);
  db.prepare("UPDATE market_products SET visibility = 'private' WHERE id = ?").run(product);
  assert.equal((await get(buyer, thread(seller))).items.at(-1).product.title, null);
  assert.equal((await relationship(seller, buyer, 'block')).status, 200);
  assert.equal((await request(buyer, thread(seller), { body: '试图继续发送' })).status, 403);
  assert.equal((await request(seller, thread(buyer), { body: '试图继续发送' })).status, 403);
  assert.equal((await get(seller, thread(buyer))).items.length, 2);
  assert.equal((await relationship(seller, buyer, 'unblock')).status, 200);
  assert.equal((await get(seller, `/api/users/${buyer.id}`)).user.relationship, 'none');
  const post = (title, visibility) => Number(db.prepare(`INSERT INTO posts (author_id, title, body_md, visibility, created_at, updated_at)
    VALUES (?, ?, '正文', ?, ?, ?)`).run(buyer.id, title, visibility, now, now).lastInsertRowid);
  const visible = post('公开标题', 'public');
  const hidden = post('私有标题', 'private');
  for (const id of [visible, hidden]) db.prepare('INSERT INTO votes VALUES (?, ?, 1, ?)').run(buyer.id, id, now);
  assert.deepEqual((await get(other, `/api/users/${buyer.id}/likes`)).items, [{ id: visible, title: '公开标题' }]);
  assert.deepEqual((await get(buyer, `/api/users/${buyer.id}/likes`)).items, [{ id: hidden, title: '私有标题' }, { id: visible, title: '公开标题' }]);
  const avatarId = randomToken(18);
  db.prepare(`INSERT INTO uploads (id, owner_id, purpose, stored_name, mime, size, created_at)
    VALUES (?, ?, 'avatar', 'avatar.jpg', 'image/jpeg', 10, ?)`).run(avatarId, buyer.id, now);
  assert.equal((await request(other, '/api/users/me/avatar', { avatarId }, 'PATCH')).status, 404);
  assert.equal((await request(buyer, '/api/users/me/avatar', { avatarId }, 'PATCH')).status, 200);
  assert.equal((await get(seller, `/api/users/${buyer.id}`)).user.avatarId, avatarId);
  assert.equal((await request(buyer, '/api/users/me/avatar', { avatarId: null }, 'PATCH')).status, 200);
  assert.equal((await get(seller, `/api/users/${buyer.id}`)).user.avatarId, null);

  // Recreate the pre-upgrade state, then run the real migration twice.
  const { initSocialSchema } = await import('../src/social.js');
  db.exec('DROP INDEX idx_dm_unread; ALTER TABLE direct_messages DROP COLUMN read_at;');
  db.prepare(`INSERT INTO notifications (user_id, title, body, href, created_at, read_at)
    VALUES (?, '收到私信', 'other 发来了一条私信。', ?, ?, ?)`).run(seller.id, `/messages?userId=${other.id}`, now, now);
  initSocialSchema(db);
  assert.equal(await hasUnread(seller), true);
  assert.equal((await get(seller, thread(buyer))).unreadThroughId, latest.id);
  assert.equal((await get(seller, thread(other))).unreadThroughId, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages WHERE read_at IS NULL').get().n, 1);
  assert.deepEqual(await (await read(seller, buyer, latest.id)).json(), { changed: true });
  initSocialSchema(db);
  assert.equal(await hasUnread(seller), false);
  assert.deepEqual((await get(seller, '/api/notifications')).items.map(({ title }) => title), ['好友请求']);
});
