import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const origin = 'https://wall.example.test';
const webhook = 'https://mail.example.test/verification';

test('production registration no longer uses one-time invites', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'bnds-registration-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  Object.assign(process.env, {
    NODE_ENV: 'production',
    DATA_DIR: dir,
    DB_PATH: join(dir, 'campus-wall.db'),
    UPLOAD_DIR: join(dir, 'uploads'),
    WEB_DIST: join(dir, '..', 'bnds-registration-no-web-dist'),
    APP_ORIGINS: origin,
    COOKIE_SECURE: 'true',
    TRUST_PROXY: 'false',
    ADMIN_NICKNAME: 'bootstrap-admin',
    ADMIN_STUDENT_ID: 'A10001',
    ADMIN_REAL_NAME: '测试管理员',
    ADMIN_PASSWORD: `Strong-${randomBytes(24).toString('hex')}`,
    MAIL_MODE: 'webhook',
    MAIL_WEBHOOK_URL: webhook,
    EMAIL_OTP_SECRET: randomBytes(32).toString('hex'),
    REGISTER_REQUIRE_INVITE: 'true',
  });
  const { createApp } = await import('../src/app.js');
  const { prepareDatabase, closeDatabase } = await import('../src/db.js');
  const { addMinutes, codeHash, nowIso, randomToken, sha256 } = await import('../src/utils.js');
  const { hashPassword } = await import('../src/password.js');

  let server;
  try {
    let db = await prepareDatabase();
    assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'registration_invites'").get(), undefined);
    assert.ok(!db.prepare('PRAGMA table_info(registration_drafts)').all().some((column) => column.name === 'invite_hash'));

    const roster = [
      { studentId: 'T10001', realName: '测试学生甲', nickname: '新成员甲' },
      { studentId: 'T10002', realName: '测试学生乙', nickname: '新成员乙' },
      { studentId: 'T10003', realName: '测试学生丙', nickname: '新成员丙' },
    ];
    for (const { studentId, realName } of roster) {
      db.prepare('INSERT INTO students (student_id, name, created_at) VALUES (?, ?, ?)').run(studentId, realName, nowIso());
    }

    // Simulate an existing database whose pending draft carries obsolete invite metadata.
    const legacy = roster[2];
    const draftId = randomToken(12);
    const draftToken = randomToken();
    const savedCode = '123456';
    const password = 'testpass123';
    db.exec(`ALTER TABLE registration_drafts ADD COLUMN invite_hash TEXT;
      CREATE TABLE registration_invites (
        student_id TEXT PRIMARY KEY REFERENCES students(student_id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );`);
    db.prepare('INSERT INTO registration_invites VALUES (?, ?, ?)').run(legacy.studentId, sha256('obsolete-token'), addMinutes(-1));
    db.prepare(`INSERT INTO registration_drafts
      (id, token_hash, student_id, real_name, nickname, password_hash, email, code_hash, expires_at, created_at, invite_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      draftId, sha256(draftToken), legacy.studentId, legacy.realName, legacy.nickname, await hashPassword(password),
      'legacy@example.test', codeHash(savedCode, draftId), addMinutes(10), nowIso(), sha256('obsolete-token'),
    );
    closeDatabase();
    db = await prepareDatabase();

    // Intercept only the outbound mail webhook; requests to the app use real HTTP.
    const nativeFetch = fetch;
    const outbound = [];
    t.mock.method(globalThis, 'fetch', (url, options) => {
      if (url === webhook) {
        outbound.push(JSON.parse(options.body));
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return nativeFetch(url, options);
    });
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const post = async (route, body) => {
      const response = await fetch(`${base}/auth/register${route}`, {
        method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      return { response, json: await response.json() };
    };
    const features = (await (await fetch(`${base}/meta`)).json()).features;
    assert.ok(!Object.hasOwn(features, 'registrationInviteRequired'));
    assert.equal(features.devEmailCodes, false);

    const invalid = await post('/precheck', { ...roster[0], realName: roster[1].realName });
    assert.equal(invalid.response.status, 422);
    assert.equal(invalid.json.error.code, 'ROSTER_MISMATCH');
    assert.equal((await post('/precheck', roster[0])).response.status, 200);
    const registered = await post('', { ...roster[0], password, confirmPassword: password });
    assert.equal(registered.response.status, 201);
    assert.equal(registered.json.requiresEmailVerification, false);
    assert.match(registered.response.headers.get('set-cookie'), /\bSecure\b/i);
    const duplicate = await post('/precheck', roster[0]);
    assert.equal(duplicate.response.status, 409);
    assert.equal(duplicate.json.error.code, 'STUDENT_TAKEN');

    const email = 'new@example.test';
    const fresh = await post('', { ...roster[1], password, confirmPassword: password, email });
    assert.equal(fresh.response.status, 201);
    assert.equal(fresh.json.requiresEmailVerification, true);
    assert.ok(!Object.hasOwn(fresh.json, 'devCode'));
    assert.deepEqual(outbound.map(({ to, purpose }) => [to, purpose]), [[email, 'register']]);
    const resent = await post('/resend', { draftToken: fresh.json.draftToken });
    assert.equal(resent.response.status, 200);
    assert.ok(!Object.hasOwn(resent.json, 'devCode'));
    const verified = await post('/verify', { draftToken: fresh.json.draftToken, code: outbound[1].code });
    assert.equal(verified.response.status, 201);
    assert.equal(verified.json.user.emailVerified, true);

    const continued = await post('/verify', { draftToken, code: savedCode });
    assert.equal(continued.response.status, 201);
    assert.equal(continued.json.user.nickname, legacy.nickname);
    assert.equal(continued.json.user.emailVerified, true);
    assert.equal(db.prepare('SELECT id FROM registration_drafts WHERE id = ?').get(draftId), undefined);
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    closeDatabase();
  }
});
