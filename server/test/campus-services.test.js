import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlP4AAAAASUVORK5CYII=', 'base64');

test('campus boards protect lost-item details and support help, DM, status and optional feed copies', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bnds-campus-services-'));
  Object.assign(process.env, {
    NODE_ENV: 'test', DATA_DIR: directory, UPLOAD_DIR: path.join(directory, 'uploads'),
    DB_PATH: path.join(directory, 'test.sqlite'), MAIL_MODE: 'disabled', MODERATION_ENABLED: 'false',
  });
  const { initDatabase, closeDatabase } = await import('../src/db.js');
  const { createApp } = await import('../src/app.js');
  const { initCampusServices } = await import('../src/campus-services.js');
  const { config } = await import('../src/config.js');
  const { addDays, nowIso, randomToken, sha256 } = await import('../src/utils.js');
  const db = initDatabase();
  assert.ok(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'campus_service_entries'").get());
  initCampusServices(db); // Safe to run again on an existing site.
  const server = createApp().listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    closeDatabase();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  function addUser(studentId, nickname, status = 'active', role = 'user') {
    const now = nowIso();
    db.prepare('INSERT INTO students VALUES (?, ?, ?)').run(studentId, '真实姓名', now);
    const id = Number(db.prepare(`INSERT INTO users (student_id, real_name, nickname, password_hash, status, role, created_at)
      VALUES (?, '真实姓名', ?, 'unused', ?, ?, ?)`).run(studentId, nickname, status, role, now).lastInsertRowid);
    const token = randomToken();
    const csrf = randomToken();
    db.prepare('INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(token), id, csrf, now, addDays(1));
    return { id, headers: { cookie: `${config.cookieName}=${token}`, 'x-csrf-token': csrf } };
  }
  async function request(route, viewer, expected, { method = 'GET', body, csrf = true, outside = false } = {}) {
    const headers = { ...viewer?.headers };
    if (!csrf) delete headers['x-csrf-token'];
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${outside ? '' : '/campus-services'}${route}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, `${method} ${route}: ${JSON.stringify(data)}`);
    return data;
  }
  async function uploadImage(viewer, expected, { purpose = 'campus_lost', bytes = PNG } = {}) {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'image/png' }), 'sample.png');
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/uploads?purpose=${purpose}`, {
      method: 'POST', headers: viewer?.headers, body: form,
    });
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  }
  async function readImage(id, viewer, expected) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/files/${id}`, { headers: viewer?.headers });
    assert.equal(response.status, expected);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    if (expected === 200) {
      assert.equal(response.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
    } else {
      await response.arrayBuffer();
    }
  }
  const owner = addUser('DEMO0010', '登记人');
  const peer = addUser('DEMO0011', '同学');
  const muted = addUser('TEST0003', '禁言用户', 'muted');
  const admin = addUser('TEST0004', '管理员', 'active', 'admin');
  const loss = { kind: 'lost', category: 'card', area: 'library', eventDate: '2025-11-08', timeSlot: 'afternoon', syncToFeed: true };
  const postLoss = (viewer, expected, body = loss, csrf = true) => request('/lost-found', viewer, expected, { method: 'POST', body, csrf });

  await request('/lost-found', null, 401);
  await postLoss(null, 401);
  await postLoss(owner, 403, loss, false);
  await postLoss(muted, 403);
  await postLoss(owner, 422, { ...loss, body: '身份证号码或物品的精确特征' });
  await postLoss(owner, 422, { ...loss, area: '图书馆第三层靠门的椅子下面' });
  await postLoss(owner, 422, { ...loss, eventDate: '2025-11-08T03:04:05Z' });
  await postLoss(owner, 422, { ...loss, eventDate: '9999-01-01' });

  assert.equal((await uploadImage(owner, 415, { bytes: Buffer.from('not an actual image') })).error.code, 'UNSUPPORTED_IMAGE');
  const { id: firstImage } = await uploadImage(owner, 201);
  const { id: secondImage } = await uploadImage(owner, 201);
  const { id: wrongPurpose } = await uploadImage(peer, 201, { purpose: 'post' });
  await readImage(firstImage, owner, 404);
  await readImage(firstImage, peer, 404);
  await postLoss(peer, 422, { ...loss, kind: 'found', imageIds: [firstImage] });
  await postLoss(peer, 422, { ...loss, imageIds: Array(4).fill(firstImage) });
  await postLoss(peer, 400, { ...loss, imageIds: [firstImage] });
  await postLoss(peer, 400, { ...loss, imageIds: [wrongPurpose] });
  await postLoss(owner, 400, { ...loss, imageIds: [firstImage, firstImage] }); // Rolls back the first binding.
  const imageIds = [secondImage, firstImage];
  const { item: entry } = await postLoss(owner, 201, { ...loss, imageIds });
  assert.deepEqual(entry.imageIds, imageIds);
  await postLoss(owner, 400, { ...loss, imageIds: [firstImage] });
  await readImage(firstImage, null, 401);
  await readImage(firstImage, owner, 200);
  await readImage(secondImage, peer, 200);
  await readImage(secondImage, muted, 200);
  assert.deepEqual((await request(`/lost-found/${entry.id}`, peer, 200)).item.imageIds, imageIds);
  await request('/posts', owner, 400, { method: 'POST', outside: true,
    body: { title: '不能把寻物图片绑定到普通帖子', body: '请到板块查看。', imageIds } });
  assert.ok(entry.feedPostId);
  const list = await request('/lost-found?category=card&status=open', peer, 200);
  assert.equal(list.options.areas.library, '图书馆区域');
  assert.equal(list.items[0].id, entry.id);
  assert.equal(list.items[0].isOwner, false);
  assert.equal(list.items[0].status, 'open');
  assert.equal(list.items[0].body, undefined);
  assert.deepEqual(list.items[0].imageIds, imageIds);
  assert.deepEqual(list.items[0].author, { id: owner.id, nickname: '登记人' });
  assert.doesNotMatch(JSON.stringify(list), /真实姓名|DEMO0010/);
  const { post: feedPost } = await request(`/posts/${entry.feedPostId}`, peer, 200, { outside: true });
  assert.match(feedPost.body, new RegExp(`/lost-found\\?entry=${entry.id}`));
  assert.match(feedPost.body, /2025-11-08（下午）/);
  assert.ok(!JSON.stringify(feedPost).includes(firstImage));
  const moderateLoss = (action) => request(`/admin/content/post/${entry.feedPostId}/moderate`, admin, 200,
    { method: 'POST', body: { action }, outside: true });
  await moderateLoss('self_only');
  await request(`/lost-found/${entry.id}`, owner, 404);
  await readImage(firstImage, owner, 404);
  await readImage(firstImage, peer, 404);
  await readImage(firstImage, admin, 404);
  await moderateLoss('public');
  await readImage(firstImage, peer, 200);
  db.prepare("UPDATE users SET status = 'banned' WHERE id = ?").run(owner.id);
  await request(`/lost-found/${entry.id}`, peer, 404);
  await readImage(firstImage, peer, 404);
  db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(owner.id);

  const setStatus = (board, id, viewer, expected, status) => request(`/${board}/${id}/status`, viewer, expected,
    { method: 'PATCH', body: { status } });
  await setStatus('lost-found', entry.id, peer, 403, 'resolved');
  await setStatus('help', entry.id, owner, 404, 'resolved');
  await setStatus('lost-found', entry.id, owner, 422, 'invalid');
  const { item: closed } = await setStatus('lost-found', entry.id, owner, 200, 'resolved');
  assert.equal(closed.status, 'resolved');
  assert.ok(closed.resolvedAt);
  assert.equal((await request('/lost-found?status=open', peer, 200)).items.length, 0);
  assert.equal((await request(`/lost-found/${entry.id}`, peer, 200)).item.status, 'resolved');
  assert.deepEqual(closed.imageIds, imageIds);
  await readImage(firstImage, peer, 200);
  const { item: reopened } = await setStatus('lost-found', entry.id, owner, 200, 'open');
  assert.equal(reopened.resolvedAt, null);
  const { item: found } = await postLoss(owner, 201, { ...loss, kind: 'found', syncToFeed: false });
  assert.equal(found.kind, 'found');
  assert.equal(found.feedPostId, null);
  assert.equal(found.imageIds, undefined);
  const first = await request('/lost-found?pageSize=1', peer, 200);
  assert.equal(first.hasMore, true);
  assert.equal(first.items[0].id, found.id);
  const second = await request('/lost-found?pageSize=1&page=2', peer, 200);
  assert.equal(second.hasMore, false);
  assert.equal(second.items[0].id, entry.id);

  const help = { category: 'resources', title: '求数学讲义', body: '**科目：** 数学\n\n\\(x^2\\) 的练习题' };
  await request('/help', peer, 422, { method: 'POST', body: { ...help, category: 'keys' } });
  await request('/help', peer, 422, { method: 'POST', body: { ...help, imageIds } });
  const { item: helpEntry } = await request('/help', peer, 201, { method: 'POST', body: help });
  assert.equal(helpEntry.body, help.body);
  assert.equal(helpEntry.feedPostId, null);
  assert.deepEqual((await request('/help?category=resources', owner, 200)).options.categories,
    { resources: '求资料', borrow: '借物', teammates: '找队友' });
  assert.equal((await setStatus('help', helpEntry.id, peer, 200, 'resolved')).item.status, 'resolved');
  const { item: dm } = await request(`/social/messages/${entry.author.id}`, peer, 201,
    { method: 'POST', body: { body: '我们可以在这里核对物品特征。' }, outside: true });
  assert.equal(dm.body, '我们可以在这里核对物品特征。');
  const { item: helpCopy } = await request('/help', peer, 201, { method: 'POST', body: { ...help, category: 'teammates', syncToFeed: true } });
  assert.ok(helpCopy.feedPostId);
  const { post: helpPost } = await request(`/posts/${helpCopy.feedPostId}`, owner, 200, { outside: true });
  assert.ok(helpPost.body.includes(help.body));
  assert.ok(helpPost.body.includes(`/help?entry=${helpCopy.id}`));
  await request(`/lost-found/${entry.id}`, peer, 403, { method: 'DELETE' });
  await request(`/lost-found/${entry.id}`, owner, 200, { method: 'DELETE' });
  await request(`/lost-found/${entry.id}`, peer, 404);
  await request(`/posts/${entry.feedPostId}`, peer, 404, { outside: true });
  await readImage(firstImage, peer, 404);
  await readImage(firstImage, owner, 404);
  const { item: empty } = await postLoss(peer, 201, { ...loss, syncToFeed: false });
  assert.deepEqual(empty.imageIds, []);
  const { id: unsyncedImage } = await uploadImage(peer, 201);
  const { item: unsynced } = await postLoss(peer, 201, { ...loss, syncToFeed: false, imageIds: [unsyncedImage] });
  assert.equal(unsynced.feedPostId, null);
  await readImage(unsyncedImage, owner, 200);
  await request(`/lost-found/${unsynced.id}`, admin, 200, { method: 'DELETE' });
  await readImage(unsyncedImage, peer, 404);
  const moderate = (action) => request(`/admin/content/post/${helpCopy.feedPostId}/moderate`, admin, 200,
    { method: 'POST', body: { action }, outside: true });
  await moderate('self_only');
  await request(`/help/${helpCopy.id}`, owner, 404);
  assert.ok(!(await request('/help', owner, 200)).items.some(({ id }) => id === helpCopy.id));
  await moderate('public');
  await request(`/help/${helpCopy.id}`, owner, 200);
  await moderate('delete');
  await request(`/help/${helpCopy.id}`, owner, 404);
  await request(`/posts/${helpCopy.feedPostId}`, peer, 404, { outside: true });
  await request(`/help/${helpEntry.id}`, admin, 200, { method: 'DELETE' });
  await request(`/help/${helpEntry.id}`, owner, 404);
});
