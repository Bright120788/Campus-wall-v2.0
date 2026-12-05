import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('post appeal review, direct restoration, and audit filters agree on access and state', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bnds-appeals-'));
  process.env.NODE_ENV = 'test';
  process.env.DATA_DIR = dataDir;
  process.env.UPLOAD_DIR = path.join(dataDir, 'uploads');
  process.env.DB_PATH = path.join(dataDir, 'appeals.db');
  process.env.MAIL_MODE = 'disabled';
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
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const now = nowIso();
  function user(studentId, realName, nickname, role = 'user') {
    db.prepare('INSERT INTO students VALUES (?, ?, ?)').run(studentId, realName, now);
    const id = Number(db.prepare(`INSERT INTO users (student_id, real_name, nickname, password_hash, role, created_at)
      VALUES (?, ?, ?, 'unused', ?, ?)`).run(studentId, realName, nickname, role, now).lastInsertRowid);
    const token = randomToken();
    const csrf = randomToken();
    db.prepare('INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(token), id, csrf, now, addDays(1));
    return { id, cookie: `${config.cookieName}=${token}`, 'x-csrf-token': csrf };
  }
  const owner = user('DEMO0010', '作者', '发帖人');
  const peer = user('DEMO0011', '其他人', '旁观者');
  const admin = user('TEST0003', '管理真名', '管理员昵称', 'admin');
  const request = (route, viewer, body) => fetch(`http://127.0.0.1:${server.address().port}/api${route}`, {
    ...(body !== undefined ? { method: 'POST', body: JSON.stringify(body) } : null),
    headers: { cookie: viewer.cookie, 'x-csrf-token': viewer['x-csrf-token'],
      ...(body !== undefined ? { 'content-type': 'application/json' } : null) },
  });
  async function expect(route, viewer, status, body) {
    const res = await request(route, viewer, body);
    const text = await res.text();
    assert.equal(res.status, status, `${route}: ${text}`);
    return res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text;
  }
  function post(visibility, deletedAt = null) {
    return Number(db.prepare(`INSERT INTO posts (author_id, title, body_md, visibility, moderation_note, created_at, updated_at, deleted_at)
      VALUES (?, '申诉测试', '测试正文', ?, '原处置说明', ?, ?, ?)`).run(owner.id, visibility, now, now, deletedAt).lastInsertRowid);
  }

  const postId = post('private');
  const appealPath = `/posts/${postId}/visibility-appeal`;
  await expect(appealPath, peer, 404, { reason: '不能代提' });
  await expect(`/posts/${post('public')}/visibility-appeal`, owner, 404, { reason: '当前公开' });
  await expect('/admin/post-appeals', owner, 403);
  assert.deepEqual(await expect(appealPath, owner, 200), { appeal: null });
  const first = (await expect(appealPath, owner, 201, { reason: '第一次申诉' })).appeal;
  await expect(appealPath, owner, 409, { reason: '重复提交' });
  const pending = await expect('/admin/post-appeals', admin, 200);
  assert.deepEqual(pending.items.map((row) => row.id), [first.id]);
  await expect(`/admin/post-appeals/${first.id}/handle`, admin, 422, { decision: 'reject' });
  await expect(`/admin/post-appeals/${first.id}/handle`, admin, 200, { decision: 'reject', note: '请说明用途' });
  assert.equal((await expect(appealPath, owner, 200)).appeal.resolutionNote, '请说明用途');
  assert.equal(db.prepare('SELECT visibility FROM posts WHERE id = ?').get(postId).visibility, 'private');
  const second = (await expect(appealPath, owner, 201, { reason: '补充说明' })).appeal;
  await expect(`/admin/post-appeals/${second.id}/handle`, admin, 200, { decision: 'approve' });
  await expect(`/admin/post-appeals/${second.id}/handle`, admin, 409, { decision: 'approve' });
  await expect(`/posts/${postId}`, peer, 200);
  assert.equal(db.prepare('SELECT moderation_note FROM posts WHERE id = ?').get(postId).moderation_note, '');
  const alerts = db.prepare('SELECT title, href FROM notifications WHERE user_id = ? ORDER BY id').all(owner.id);
  assert.deepEqual(alerts.map(({ title, href }) => [title, href]), [
    ['帖子公开申诉已驳回', `/post/${postId}`], ['帖子公开申诉已通过', `/post/${postId}`],
  ]);

  const otherId = post('private');
  const third = (await expect(`/posts/${otherId}/visibility-appeal`, owner, 201, { reason: '请求恢复公开' })).appeal;
  const moderate = (id, action, status) => expect(`/admin/content/post/${id}/moderate`, admin, status, { action });
  await moderate(otherId, 'none', 200);
  assert.equal(db.prepare('SELECT visibility FROM posts WHERE id = ?').get(otherId).visibility, 'private');
  await moderate(otherId, 'public', 200);
  assert.equal(db.prepare('SELECT status FROM post_appeals WHERE id = ?').get(third.id).status, 'approved');
  await moderate(post('private', now), 'public', 409);

  const reportPostId = post('private');
  function report(targetId) {
    return Number(db.prepare(`INSERT INTO reports (reporter_id, target_type, target_id, reason_type, detail, created_at)
      VALUES (?, 'post', ?, 'other', '测试举报', ?)`).run(peer.id, targetId, now).lastInsertRowid);
  }
  const handleReport = (id, decision, action) => expect(`/admin/reports/${id}/handle`, admin, 200, { decision, action });
  const visibility = () => db.prepare('SELECT visibility FROM posts WHERE id = ?').get(reportPostId).visibility;
  await handleReport(report(reportPostId), 'dismissed', 'public');
  assert.equal(visibility(), 'private');
  await handleReport(report(reportPostId), 'resolved', undefined);
  assert.equal(visibility(), 'private');
  await handleReport(report(reportPostId), 'resolved', 'public');
  assert.equal(visibility(), 'public');

  const search = new URLSearchParams({ studentId: 'TEST0003', realName: '真名', nickname: '员昵称',
    action: 'admin.post.public', from: now, to: addDays(1) });
  const filtered = await expect(`/admin/logs?${search}`, admin, 200);
  assert.deepEqual(filtered.items.map((row) => row.targetId), [String(reportPostId), String(otherId)]);
  assert.equal((await expect('/admin/logs?studentId=2026000', admin, 200)).total, 0);
  const csv = await expect(`/admin/logs/export?${search}`, admin, 200);
  assert.match(csv, /admin\.post\.public/);
  assert.doesNotMatch(csv, /post\.appeal\./);
  await expect('/admin/logs?from=2026-03-02&to=2026-03-01', admin, 422);
});
