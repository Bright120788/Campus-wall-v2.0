import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(here, '.test-data');

process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = 'true';
process.env.RATE_LIMIT_ENABLED = 'false';
process.env.MAIL_MODE = 'console';
process.env.DEV_EMAIL_CODES = 'true';
// Leftover settings from an older deployment must not change registration.
process.env.REGISTER_REQUIRE_INVITE = 'true';

let server;
let base;
let closeDatabase;

before(async () => {
  fs.rmSync(dataDir, { recursive: true, force: true });
  const db = await import('../src/db.js');
  closeDatabase = db.closeDatabase;
  await db.prepareDatabase();
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
  closeDatabase?.();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function request(pathname, { method = 'GET', body, cookie, csrf } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (csrf) headers['x-csrf-token'] = csrf;
  let payload = body;
  if (body && !(body instanceof FormData)) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const response = await fetch(base + pathname, { method, headers, body: payload });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  const setCookie = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie');
  return {
    response,
    json,
    cookie: setCookie ? setCookie.split(';')[0] : undefined,
  };
}

function authorize(result) {
  assert.ok(result.cookie, 'session cookie missing');
  assert.ok(result.json.csrfToken, 'csrf token missing');
  return { cookie: result.cookie, csrf: result.json.csrfToken };
}

test('campus wall core flow', async (t) => {
  await t.test('public surface is limited to meta', async () => {
    const meta = await request('/api/meta');
    assert.equal(meta.response.status, 200);
    assert.equal(meta.json.appName, '十一校园墙');
    assert.equal(Object.hasOwn(meta.json.features, 'registrationInviteRequired'), false);
    assert.ok(meta.json.disclaimer.full.join('').length > 100);

    assert.equal((await request('/api/feed')).response.status, 401);
    assert.equal((await request('/api/posts/1')).response.status, 401);
    assert.equal((await request('/api/ranking')).response.status, 401);
  });

  const admin = authorize(
    await request('/api/auth/login', {
      method: 'POST',
      body: { nickname: 'admin', password: 'password' },
    }),
  );

  await t.test('admin can see seeded content and dashboard', async () => {
    const feed = await request('/api/feed?pageSize=20', { cookie: admin.cookie });
    assert.equal(feed.response.status, 200);
    assert.equal(feed.json.total, 7);
    assert.equal(feed.json.items[0].visibility, 'public');

    const overview = await request('/api/admin/overview', { cookie: admin.cookie });
    assert.equal(overview.response.status, 200);
    assert.equal(overview.json.counts.students, 12);
    assert.equal(overview.json.counts.pendingReports, 1);
  });

  await t.test('hot feeds omit zero-engagement and same-account-only posts', async () => {
    const tag = '热榜回归';
    const created = await request('/api/posts', { method: 'POST', ...admin, body: { title: '热榜门槛测试', body: '普通动态', tags: [tag] } });
    assert.equal(created.response.status, 201);
    const id = created.json.post.id;
    const list = (sort) => request(`/api/feed?sort=${sort}&tag=${encodeURIComponent(tag)}`, admin);
    assert.equal((await list('latest')).json.total, 1);
    assert.equal((await list('hot')).json.total, 0);
    const login = async (nickname) => authorize(await request('/api/auth/login', { method: 'POST', body: { nickname, password: 'campus123' } }));
    const first = await login('林间晚风');
    const second = await login('物理不及格');
    assert.equal((await request(`/api/posts/${id}/vote`, { method: 'POST', ...first, body: { value: 1 } })).response.status, 200);
    assert.equal((await request(`/api/posts/${id}/bookmark`, { method: 'POST', ...first })).response.status, 200);
    assert.equal((await list('hot')).json.total, 0);
    assert.equal((await request(`/api/posts/${id}/vote`, { method: 'POST', ...second, body: { value: 1 } })).response.status, 200);
    assert.equal((await list('hot')).json.items[0].id, id);
    assert.ok((await request('/api/ranking?limit=20', admin)).json.items.some((item) => item.post.id === id));
    assert.equal((await request(`/api/posts/${id}`, { method: 'DELETE', ...admin })).response.status, 200);
  });

  await t.test('registration checks roster and account availability without invites', async () => {
    const identity = { studentId: 'S1234', realName: '测试名单', nickname: '新名单用户' };
    const password = 'testpass123';
    const body = { ...identity, password, confirmPassword: password };
    const register = (data) => request('/api/auth/register', { method: 'POST', body: data });
    const precheck = (data) => request('/api/auth/register/precheck', { method: 'POST', body: data });

    const absent = await register(body);
    assert.equal(absent.response.status, 422);
    assert.equal(absent.json.error.code, 'ROSTER_MISMATCH');
    assert.equal((await request('/api/admin/students', {
      method: 'POST', ...admin, body: { studentId: identity.studentId, name: identity.realName },
    })).response.status, 201);
    for (const result of [
      await precheck({ ...identity, realName: '名字不匹配' }),
      await register({ ...body, realName: '名字不匹配' }),
    ]) {
      assert.equal(result.response.status, 422);
      assert.equal(result.json.error.code, 'ROSTER_MISMATCH');
    }
    const nicknameTaken = await register({ ...body, nickname: 'ADMIN' });
    assert.equal(nicknameTaken.response.status, 409);
    assert.equal(nicknameTaken.json.error.code, 'NICKNAME_TAKEN');
    const emailTaken = await register({ ...body, email: 'LINWAN@example.com' });
    assert.equal(emailTaken.response.status, 409);
    assert.equal(emailTaken.json.error.code, 'EMAIL_TAKEN');
    const badPassword = await register({ ...body, confirmPassword: 'different' });
    assert.equal(badPassword.response.status, 422);
    assert.equal(badPassword.json.error.code, 'VALIDATION_ERROR');

    assert.equal((await precheck({ ...identity, invite: 'obsolete field' })).response.status, 200);
    const registered = await register(body);
    assert.equal(registered.response.status, 201);
    assert.equal(registered.json.user.nickname, identity.nickname);
    authorize(registered);
    const duplicate = await register(body);
    assert.equal(duplicate.response.status, 409);
    assert.equal(duplicate.json.error.code, 'STUDENT_TAKEN');
    assert.equal(duplicate.json.error.details.canAppeal, true);

    const oldRoute = await request(`/api/admin/students/${identity.studentId}/invite`, { method: 'POST', ...admin });
    assert.equal(oldRoute.response.status, 404);
    assert.equal(oldRoute.json.error.code, 'NOT_FOUND');
  });

  let student;
  await t.test('student registers with a nickname and no email', async () => {
    const precheck = await request('/api/auth/register/precheck', {
      method: 'POST',
      body: { studentId: 'DEMO0011', realName: '演示学生子', nickname: '测试演示学生子' },
    });
    assert.equal(precheck.response.status, 200);

    const registered = await request('/api/auth/register', {
      method: 'POST',
      body: {
        studentId: 'DEMO0011',
        realName: '演示学生子',
        nickname: '测试演示学生子',
        password: 'testpass123',
        confirmPassword: 'testpass123',
        email: '',
      },
    });
    assert.equal(registered.response.status, 201);
    assert.equal(registered.json.requiresEmailVerification, false);
    assert.equal(registered.json.user.nickname, '测试演示学生子');
    student = authorize(registered);

    const duplicate = await request('/api/auth/register/precheck', {
      method: 'POST',
      body: { studentId: 'DEMO0011', realName: '演示学生子', nickname: '另一个昵称' },
    });
    assert.equal(duplicate.response.status, 409);
    assert.equal(duplicate.json.error.code, 'STUDENT_TAKEN');
    assert.equal(duplicate.json.error.details.canAppeal, true);
  });

  await t.test('a promoted user can enter the admin console, and demotion takes effect', async () => {
    const users = await request('/api/admin/users?q=%E6%B5%8B%E8%AF%95%E6%BC%94%E7%A4%BA%E5%AD%A6%E7%94%9F%E5%AD%90', {
      cookie: admin.cookie,
    });
    assert.equal(users.response.status, 200);
    const target = users.json.items.find((item) => item.nickname === '测试演示学生子');
    assert.ok(target, 'registered student should be listed');

    const promoted = await request(`/api/admin/users/${target.id}`, {
      method: 'PATCH',
      cookie: admin.cookie,
      csrf: admin.csrf,
      body: { role: 'admin' },
    });
    assert.equal(promoted.response.status, 200);

    const adminAccess = await request('/api/admin/overview', { cookie: student.cookie });
    assert.equal(adminAccess.response.status, 200);

    const demoted = await request(`/api/admin/users/${target.id}`, {
      method: 'PATCH',
      cookie: admin.cookie,
      csrf: admin.csrf,
      body: { role: 'user' },
    });
    assert.equal(demoted.response.status, 200);
    assert.equal((await request('/api/admin/overview', { cookie: student.cookie })).response.status, 403);
  });

  let postId;
  await t.test('student publishes, comments, replies, votes and bookmarks', async () => {
    const created = await request('/api/posts', {
      method: 'POST',
      cookie: student.cookie,
      csrf: student.csrf,
      body: {
        title: '测试帖子：校园墙的端到端流程',
        body: '正文支持 **Markdown**，也支持 $E=mc^2$。',
        tags: ['测试', '校园'],
        visibility: 'public',
      },
    });
    assert.equal(created.response.status, 201);
    postId = created.json.post.id;
    assert.ok(postId);

    const comment = await request(`/api/posts/${postId}/comments`, {
      method: 'POST',
      cookie: student.cookie,
      csrf: student.csrf,
      body: { body: '这是一条评论。' },
    });
    assert.equal(comment.response.status, 201);

    const reply = await request(`/api/posts/${postId}/comments`, {
      method: 'POST',
      cookie: student.cookie,
      csrf: student.csrf,
      body: { body: '这是对评论的回复。', parentId: comment.json.comment.id },
    });
    assert.equal(reply.response.status, 201);
    assert.equal(reply.json.comment.parentId, comment.json.comment.id);

    const vote = await request(`/api/posts/${postId}/vote`, {
      method: 'POST',
      cookie: student.cookie,
      csrf: student.csrf,
      body: { value: 1 },
    });
    assert.equal(vote.response.status, 200);

    const bookmark = await request(`/api/posts/${postId}/bookmark`, {
      method: 'POST',
      cookie: student.cookie,
      csrf: student.csrf,
    });
    assert.equal(bookmark.response.status, 200);

    const bookmarks = await request('/api/bookmarks', { cookie: student.cookie });
    assert.equal(bookmarks.response.status, 200);
    assert.ok(bookmarks.json.items.some((item) => item.id === postId));
  });

  await t.test('CSRF is required for mutations', async () => {
    const blocked = await request('/api/posts', {
      method: 'POST',
      cookie: student.cookie,
      body: { title: '没有 CSRF', body: '应当被拒绝。' },
    });
    assert.equal(blocked.response.status, 403);
    assert.equal(blocked.json.error.code, 'CSRF_INVALID');
  });

  await t.test('admin handles a report and applies self-only visibility', async () => {
    const report = await request('/api/posts/5/report', {
      method: 'POST',
      cookie: student.cookie,
      csrf: student.csrf,
      body: {
        reasonType: 'other',
        detail: '自动化测试举报：请管理员核实这条内容。',
      },
    });
    assert.equal(report.response.status, 201);

    const list = await request('/api/admin/reports?status=pending', { cookie: admin.cookie });
    assert.equal(list.response.status, 200);
    const item = list.json.items.find((entry) => entry.id === report.json.reportId);
    assert.ok(item, 'new report should appear in admin list');
    assert.equal(item.targetType, 'post');

    const handled = await request(`/api/admin/reports/${item.id}/handle`, {
      method: 'POST',
      cookie: admin.cookie,
      csrf: admin.csrf,
      body: {
        decision: 'resolved',
        action: 'self_only',
        note: '自动化测试：设为仅自己可见。',
      },
    });
    assert.equal(handled.response.status, 200);

    const hidden = await request('/api/posts/5', { cookie: student.cookie });
    assert.equal(hidden.response.status, 404);
  });

  await t.test('audit trail records the actor and retains seconds precision', async () => {
    const logs = await request('/api/admin/logs?q=测试演示学生子&pageSize=50', { cookie: admin.cookie });
    assert.equal(logs.response.status, 200);
    const created = logs.json.items.find((item) => item.action === 'post.create');
    assert.ok(created);
    assert.equal(created.actorNickname, '测试演示学生子');
    assert.equal(created.actorRealName, '演示学生子');
    assert.equal(created.actorStudentId, 'DEMO0011');
    assert.match(created.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  await t.test('email registration invalidates a code after repeated wrong attempts', async () => {
    const precheck = await request('/api/auth/register/precheck', {
      method: 'POST',
      body: { studentId: 'DEMO0010', realName: '演示学生癸', nickname: '测试演示学生癸' },
    });
    assert.equal(precheck.response.status, 200);

    const registered = await request('/api/auth/register', {
      method: 'POST',
      body: {
        studentId: 'DEMO0010',
        realName: '演示学生癸',
        nickname: '测试演示学生癸',
        password: 'testpass123',
        confirmPassword: 'testpass123',
        email: 'demo.student10@example.com',
      },
    });
    assert.equal(registered.response.status, 201);
    assert.equal(registered.json.requiresEmailVerification, true);
    assert.ok(registered.json.draftToken);
    assert.match(registered.json.devCode, /^\d{6}$/);

    const wrongCode = registered.json.devCode === '000000' ? '111111' : '000000';
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const failed = await request('/api/auth/register/verify', {
        method: 'POST',
        body: { draftToken: registered.json.draftToken, code: wrongCode },
      });
      if (attempt < 5) {
        assert.equal(failed.response.status, 400);
        assert.equal(failed.json.error.code, 'CODE_INVALID');
      } else {
        assert.equal(failed.response.status, 429);
        assert.equal(failed.json.error.code, 'CODE_INVALIDATED');
      }
    }

    const resent = await request('/api/auth/register/resend', {
      method: 'POST',
      body: { draftToken: registered.json.draftToken },
    });
    assert.equal(resent.response.status, 200);
    assert.match(resent.json.devCode, /^\d{6}$/);

    const verified = await request('/api/auth/register/verify', {
      method: 'POST',
      body: { draftToken: registered.json.draftToken, code: resent.json.devCode },
    });
    assert.equal(verified.response.status, 201);
    assert.equal(verified.json.user.nickname, '测试演示学生癸');
    assert.ok(verified.json.csrfToken);
  });

  await t.test('email login sends and accepts a one-time code', async () => {
    const sent = await request('/api/auth/email/send', {
      method: 'POST',
      body: { email: 'linwan@example.com' },
    });
    assert.equal(sent.response.status, 200);
    assert.match(sent.json.devCode, /^\d{6}$/);

    const verified = await request('/api/auth/email/verify', {
      method: 'POST',
      body: { email: 'linwan@example.com', code: sent.json.devCode },
    });
    assert.equal(verified.response.status, 200);
    assert.equal(verified.json.user.nickname, '林间晚风');
    assert.ok(verified.cookie);
    assert.ok(verified.json.csrfToken);
  });

  await t.test('stolen-id appeal removes the account and its content but keeps logs', async () => {
    const restricted = await request(`/api/admin/content/post/${postId}/moderate`, {
      method: 'POST', cookie: admin.cookie, csrf: admin.csrf, body: { action: 'self_only' },
    });
    assert.equal(restricted.response.status, 200);
    const visibilityAppeal = await request(`/api/posts/${postId}/visibility-appeal`, {
      method: 'POST', cookie: student.cookie, csrf: student.csrf, body: { reason: '测试恢复公开' },
    });
    assert.equal(visibilityAppeal.response.status, 201);
    const productPhoto = new FormData();
    productPhoto.append('file', new Blob([
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlP4AAAAASUVORK5CYII=', 'base64'),
    ], { type: 'image/png' }), 'product.png');
    const uploaded = await request('/api/uploads?purpose=market_product', {
      method: 'POST', cookie: student.cookie, csrf: student.csrf, body: productPhoto,
    });
    assert.equal(uploaded.response.status, 201);
    const product = await request('/api/market/products', {
      method: 'POST', cookie: student.cookie, csrf: student.csrf,
      body: { title: '交易清理测试', body: '抢注账户发布的测试商品', visibility: 'public', priceFen: 100,
        imageIds: [uploaded.json.id], tags: ['测试'] },
    });
    assert.equal(product.response.status, 201);
    const form = new FormData();
    form.append('studentId', 'DEMO0011');
    form.append('realName', '演示学生子');
    form.append('note', '自动化测试：校园卡持有人与抢注账号不符。');
    form.append(
      'card',
      new Blob(
        [Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlP4AAAAASUVORK5CYII=', 'base64')],
        { type: 'image/png' },
      ),
      'card.png',
    );
    const submitted = await request('/api/appeals', { method: 'POST', body: form });
    assert.equal(submitted.response.status, 202);
    assert.equal(submitted.json.appealId, undefined);

    const duplicate = await request('/api/appeals', { method: 'POST', body: form });
    assert.equal(duplicate.response.status, 202);
    assert.deepEqual(duplicate.json, submitted.json);

    form.set('studentId', '99999999');
    const unmatched = await request('/api/appeals', { method: 'POST', body: form });
    assert.equal(unmatched.response.status, 202);
    assert.deepEqual(unmatched.json, submitted.json);

    const appeals = await request('/api/admin/appeals?status=pending', { cookie: admin.cookie });
    assert.equal(appeals.response.status, 200);
    const appeal = appeals.json.items.find((item) => item.studentId === 'DEMO0011');
    assert.ok(appeal);

    const handled = await request(`/api/admin/appeals/${appeal.id}/handle`, {
      method: 'POST',
      cookie: admin.cookie,
      csrf: admin.csrf,
      body: { decision: 'approve', note: '自动化测试：确认抢注。' },
    });
    assert.equal(handled.response.status, 200);
    assert.equal(handled.json.status, 'approved');

    const removedProduct = await request(`/api/market/products/${product.json.product.id}`, { cookie: admin.cookie });
    assert.equal(removedProduct.response.status, 404);
    const pendingVisibilityAppeals = await request('/api/admin/post-appeals?status=all', { cookie: admin.cookie });
    assert.equal(pendingVisibilityAppeals.response.status, 200);
    assert.equal(pendingVisibilityAppeals.json.items.some((item) => item.id === visibilityAppeal.json.appeal.id), false);
    assert.equal((await request(`/api/posts/${postId}`, { cookie: student.cookie })).response.status, 401);
    assert.equal(
      (
        await request('/api/auth/login', {
          method: 'POST',
          body: { nickname: '测试演示学生子', password: 'testpass123' },
        })
      ).response.status,
      401,
    );

    const logs = await request('/api/admin/logs?q=测试演示学生子&pageSize=50', { cookie: admin.cookie });
    const createLog = logs.json.items.find((item) => item.action === 'post.create');
    assert.ok(createLog, 'audit logs must survive account deletion');
    assert.equal(createLog.actorNickname, '测试演示学生子');
  });
});
