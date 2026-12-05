import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlP4AAAAASUVORK5CYII=', 'base64');

test('media ACL is derived from current, purpose-specific relationships', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bnds-media-'));
  process.env.NODE_ENV = 'test';
  process.env.DATA_DIR = dataDir;
  process.env.UPLOAD_DIR = path.join(dataDir, 'uploads');
  process.env.DB_PATH = path.join(dataDir, 'media.db');
  process.env.UPLOAD_MAX_BYTES = '1048576';
  process.env.RATE_LIMIT_ENABLED = 'true';
  const { initDatabase, closeDatabase } = await import('../src/db.js');
  const { createApp } = await import('../src/app.js');
  const { config } = await import('../src/config.js');
  const { addDays, nowIso, randomToken, sha256 } = await import('../src/utils.js');
  const { saveUpload } = await import('../src/uploads.js');
  const db = initDatabase();
  const server = createApp().listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    closeDatabase();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const now = nowIso();
  const user = (name, role = 'user') => {
    db.prepare('INSERT INTO students VALUES (?, ?, ?)').run(name, name, now);
    const id = Number(db.prepare(`INSERT INTO users
      (student_id, real_name, nickname, password_hash, role, created_at)
      VALUES (?, ?, ?, 'unused', ?, ?)`).run(name, name, name, role, now).lastInsertRowid);
    const token = randomToken();
    const csrf = randomToken();
    db.prepare('INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(token), id, csrf, now, addDays(1));
    return { id, headers: { cookie: `${config.cookieName}=${token}`, 'x-csrf-token': csrf } };
  };
  const owner = user('owner');
  const peer = user('peer');
  const admin = user('admin', 'admin');
  const request = (route, viewer, options = {}) => fetch(base + route, {
    ...options, headers: { ...viewer?.headers, ...options.headers },
  });
  const jsonPost = (route, viewer, body) => request(route, viewer, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const uploadImage = (purpose, bytes = PNG) => {
    const body = new FormData();
    body.append('file', new Blob([bytes], { type: 'image/png' }), 'fixture.png');
    return request(`/api/uploads?purpose=${purpose}`, owner, { method: 'POST', body });
  };
  const createPost = (viewer, imageIds, visibility = 'public', body = '测试正文。') =>
    jsonPost('/api/posts', viewer, { title: '图片测试', body, imageIds, visibility });
  const assertImage = async (url, viewer) => {
    const response = await request(url, viewer);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
  };
  const denied = async (url, viewer, status = 404) => {
    const response = await request(url, viewer);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  };

  assert.equal((await uploadImage('appeal')).status, 400);
  assert.equal((await uploadImage('post', PNG.subarray(0, 20))).status, 415);
  assert.equal((await uploadImage('post', Buffer.alloc(1048577))).status, 413);

  const uploaded = await uploadImage('post');
  assert.equal(uploaded.status, 201);
  assert.equal(uploaded.headers.get('cache-control'), 'private, no-store');
  const image = await uploaded.json();
  await assertImage(image.url, owner);
  await denied(image.url, null, 401);
  await denied(image.url, peer);
  await denied(image.url, admin);
  assert.equal((await createPost(peer, [image.id])).status, 400);
  assert.equal((await createPost(owner, [image.id, image.id])).status, 400);
  const unlinked = await createPost(owner, [], 'public', `![image](${image.url})`);
  assert.deepEqual((await unlinked.json()).post.imageIds, []);
  await denied(image.url, peer);

  const published = await createPost(owner, [image.id], 'private', `![image](${image.url})`);
  assert.equal(published.status, 201);
  const { post } = await published.json();
  assert.deepEqual(post.imageIds, [image.id]);
  await denied(image.url, peer);
  await assertImage(image.url, admin);
  assert.equal((await createPost(owner, [image.id])).status, 400);
  db.prepare("UPDATE posts SET visibility = 'public' WHERE id = ?").run(post.id);
  await assertImage(image.url, peer);
  const head = await request(image.url, peer, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('cache-control'), 'private, no-store');
  assert.equal((await jsonPost(`/api/posts/${post.id}/bookmark`, peer, {})).status, 200);
  db.prepare("UPDATE posts SET visibility = 'private' WHERE id = ?").run(post.id);
  const bookmarks = await (await request('/api/bookmarks', peer)).json();
  assert.equal(bookmarks.total, 0);
  assert.deepEqual(bookmarks.items, []);
  await denied(image.url, peer);
  const deleted = await request(`/api/posts/${post.id}`, owner, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  await denied(image.url, peer);
  await denied(image.url, admin);

  const evidence = await (await uploadImage('report')).json();
  await assertImage(evidence.url, owner);
  await denied(evidence.url, admin);
  await denied(evidence.url, peer);
  assert.equal((await createPost(owner, [evidence.id])).status, 400);
  const target = (await (await createPost(peer, [])).json()).post;
  const report = await jsonPost(`/api/posts/${target.id}/report`, owner, {
    reasonType: 'other', detail: '举报图片测试用例。', imageIds: [evidence.id],
  });
  assert.equal(report.status, 201);
  await assertImage(evidence.url, admin);
  await denied(evidence.url, peer);

  const card = await saveUpload({ buffer: PNG, purpose: 'appeal' });
  const cardUrl = `/api/files/${card.id}`;
  await denied(cardUrl, admin);
  db.prepare('INSERT INTO appeals (student_id, real_name, card_upload_id, created_at) VALUES (?, ?, ?, ?)')
    .run('owner', 'owner', card.id, now);
  await assertImage(cardUrl, admin);
  await denied(cardUrl, owner);
  await denied(cardUrl, peer);

  const filesBefore = fs.readdirSync(config.uploadDir).sort();
  await assert.rejects(saveUpload({ buffer: PNG, ownerId: 99999, purpose: 'post' }), /FOREIGN KEY constraint failed/);
  assert.deepEqual(fs.readdirSync(config.uploadDir).sort(), filesBefore);
});
