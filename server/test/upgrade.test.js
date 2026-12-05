import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = await mkdtemp(join(tmpdir(), 'bnds-upgrade-'));
process.env.DATA_DIR = dir;
process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = 'true';
const { createApp } = await import('../src/app.js');
const { prepareDatabase, closeDatabase } = await import('../src/db.js');
const { parseGuardResponse } = await import('../src/moderation.js');

test('Qwen3Guard official severity is interpreted without blocking controversial text', () => {
  assert.equal(parseGuardResponse('Safety: Safe\nCategories: None').decision, 'allow');
  assert.equal(parseGuardResponse('Safety: Unsafe\nCategories: PII').decision, 'review');
  assert.deepEqual(parseGuardResponse('Safety: Controversial\nCategories: PII, Unethical Acts').categories, ['PII', 'Unethical Acts']);
});

test('remember me is opt-in and likes do not expose private posts', async () => {
  const db = await prepareDatabase();
  const server = createApp().listen(0, '127.0.0.1');
  try {
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const base = `http://127.0.0.1:${server.address().port}`;
    async function login(nickname, password, remember) {
      const resp = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nickname, password, remember }) });
      assert.equal(resp.status, 200);
      const cookie = resp.headers.get('set-cookie');
      assert.match(cookie, /HttpOnly/i);
      if (remember) assert.match(cookie, /Max-Age=2592000\b/i);
      else assert.doesNotMatch(cookie, /Max-Age|Expires=/i);
      return { cookie: cookie.split(';')[0], ...(await resp.json()) };
    }
    const owner = await login('林间晚风', 'campus123');
    const admin = await login('admin', 'password', true);
    const aPost = db.prepare('SELECT id FROM posts WHERE visibility = ? LIMIT 1').get('private');
    db.prepare('INSERT INTO votes (post_id, user_id, value, created_at) VALUES (?, ?, 1, ?) ON CONFLICT(post_id, user_id) DO UPDATE SET value = 1').run(aPost.id, owner.user.id, new Date().toISOString());
    const response = await fetch(`${base}/api/users/${owner.user.id}/likes`, { headers: { cookie: admin.cookie } });
    assert.equal(response.status, 200);
    assert.ok(!(await response.json()).items.some((item) => item.id === aPost.id));
    assert.equal((await fetch(`${base}/api/users/${owner.user.id}/likes`)).status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    closeDatabase();
    await rm(dir, { recursive: true, force: true });
  }
});
