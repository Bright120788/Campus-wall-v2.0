import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const checker = fileURLToPath(new URL('./privacy-check.mjs', import.meta.url));
const policy = '.github/security/privacy-allowlist.json';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'campus-privacy-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env };
  delete env.CI;
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, 0, 'Test Git command failed');
  };
  const write = (path, content) => {
    const destination = join(cwd, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, content);
  };
  const stage = (path, content) => {
    write(path, content);
    git('add', '--force', '--', path);
  };
  const run = (args = [], ci = false) => spawnSync(process.execPath, [checker, ...args], {
    cwd, env: ci ? { ...env, CI: 'true' } : env, encoding: 'utf8',
  });
  git('init', '--quiet');
  return { git, write, stage, run };
}

test('reads staged bytes rather than the working copy and redacts paths and values', (t) => {
  const { stage, write, run } = fixture(t);
  const path = 'sensitive-test-name.txt';
  const data = '00000000,示例甲';
  stage(path, `${data}\n`);
  write(path, 'clean working copy\n');
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /POSSIBLE_ROSTER/);
  assert.ok(!`${result.stdout}${result.stderr}`.includes(data));
  assert.ok(!`${result.stdout}${result.stderr}`.includes(path));
  assert.ok(run(['--show-paths']).stdout.includes(path));
  assert.equal(run(['--show-paths'], true).status, 2);
  stage(path, 'clean staged copy\n');
  write(path, `${data}\n`);
  assert.equal(run().status, 0);
});

test('blocks state files, disguised binary, and populated environment templates', (t) => {
  const { stage, run } = fixture(t);
  stage('server/data/state', 'metadata');
  stage('bundle.tgz', 'fixture');
  stage('payload.txt', Buffer.from([0, 1, 2]));
  stage('server/.env.example', 'ADMIN_REAL_NAME=示例甲\n');
  stage('server/uploads/avatar.md', 'example');
  const result = run();
  assert.equal(result.status, 1);
  assert.equal(result.stdout.match(/SENSITIVE_PATH/g)?.length, 3);
  assert.match(result.stdout, /UNREVIEWED_BINARY/);
  assert.match(result.stdout, /POPULATED_ENV_TEMPLATE/);
});

test('allowlist matches only approved image bytes at the exact staged path', (t) => {
  const { stage, write, run } = fixture(t);
  const image = Buffer.from('89504e470d0a1a0a00', 'hex');
  const path = 'docs/example.png';
  const entry = { path, sha256: createHash('sha256').update(image).digest('hex'), reason: 'Synthetic image used only to test the signature check' };
  stage(path, image);
  write(policy, JSON.stringify({ version: 1, assets: [entry] }));
  assert.match(run().stdout, /UNREVIEWED_BINARY/);
  stage(policy, JSON.stringify({ version: 1, assets: [entry] }));
  assert.equal(run().status, 0);
  stage(path, Buffer.concat([image, Buffer.from('changed')]));
  assert.match(run().stdout, /UNREVIEWED_BINARY/);
  stage(policy, JSON.stringify({ version: 1, assets: [{ ...entry, path: 'docs/*.png' }] }));
  assert.equal(run().status, 2);
});
