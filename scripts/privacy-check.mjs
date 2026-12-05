import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

const policyPath = '.github/security/privacy-allowlist.json';
const maxBlob = 10 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function git(args, cwd, maxBuffer = maxBlob + 1024) {
  const result = spawnSync('git', ['--no-replace-objects', ...args], { cwd, maxBuffer, windowsHide: true });
  if (result.status !== 0 || result.error) throw new Error('Git read failed');
  return result.stdout;
}

function entriesFromIndex(root) {
  const records = utf8.decode(git(['ls-files', '--stage', '-z', '--full-name'], root)).split('\0').filter(Boolean);
  return records.map((record) => {
    const match = /^([0-7]{6}) ([a-f0-9]{40}|[a-f0-9]{64}) ([0-3])\t([\s\S]+)$/u.exec(record);
    if (!match || match[3] !== '0') throw new Error('Index is not ready for review');
    return { mode: match[1], object: match[2], path: match[4] };
  });
}

function blobSize(root, entry) {
  const size = Number(git(['cat-file', '-s', entry.object], root, 1024).toString().trim());
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid blob size');
  return size;
}

function readBlob(root, entry) {
  return git(['cat-file', 'blob', entry.object], root);
}

function loadPolicy(root, entries) {
  const policy = entries.find((entry) => entry.path === policyPath);
  if (!policy) return new Map();
  if (policy.mode !== '100644' || blobSize(root, policy) > 64 * 1024) throw new Error('Invalid privacy allowlist');
  const parsed = JSON.parse(utf8.decode(readBlob(root, policy)));
  if (parsed.version !== 1 || !Array.isArray(parsed.assets) || Object.keys(parsed).length !== 2) throw new Error('Invalid privacy allowlist');
  const approved = new Map();
  for (const item of parsed.assets) {
    if (!item || typeof item.path !== 'string' || !/^(?:docs|web\/public)\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.(?:png|jpe?g|webp|gif)$/u.test(item.path)
      || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(item.sha256)
      || typeof item.reason !== 'string' || item.reason.trim().length < 12 || /[\r\n]/u.test(item.reason)
      || Object.keys(item).length !== 3 || approved.has(item.path)) throw new Error('Invalid privacy allowlist');
    approved.set(item.path, item.sha256);
  }
  return approved;
}

function sensitivePath(path) {
  const p = path.toLowerCase();
  const parts = p.split('/');
  const file = parts.at(-1);
  return /(?:^|\/)server\/(?:data|test\/\.test-data)\//u.test(p)
    || parts.some((part) => /^(?:node_modules|\.npm-cache|\.tmp|\.edge(?:-.*)?|\.ssh|\.aws|uploads?|backups?|dumps?|exports?)$/u.test(part))
    || (p !== 'server/.env.example' && /^\.env(?:\.|$)/u.test(file))
    || /^\.(?:npmrc|netrc|pypirc|htpasswd)$/u.test(file)
    || /\.(?:sqlite3?|db)(?:-(?:wal|shm|journal))?$|\.(?:sqlite3?|db|sql)\.(?:bak|old|backup)$|\.(?:zip|rar|7z|tar|tgz|gz|bz2|xz|zst|pem|key|pfx|p12|jks|kdbx|csv|tsv|xlsx?|ods|bak|log|har|pcap|heic|pdf)$/u.test(file)
    || /(?:^|[._-])(?:credentials?|roster|student[-_ ]?(?:roster|list|export)|audit[-_ ]?(?:log|export)|(?:user|student|email|database)[-_ ]?(?:dump|backup|export))(?:[._-]|$)|名单|花名册|通讯录/u.test(file)
    || /^(?:id_rsa|id_ed25519|id_ecdsa)(?:\.|$)/u.test(file);
}

function textFindings(text, path) {
  const findings = new Set();
  if (/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/u.test(text)) findings.add('PRIVATE_KEY');
  if (/^version https:\/\/git-lfs\.github\.com\/spec\/v1\r?\n/u.test(text)) findings.add('OPAQUE_POINTER');
  if (/^\s*["']?(?:\d{6,16}|[a-z]\d{5,15})["']?[,，\t; ]+["']?[\p{Script=Han}·]{2,15}["']?(?:\s*[,，;\t].*|\s*)$/imu.test(text)
    || /^\s*["']?(?:student[_ -]?id|学号)["']?\s*[,，\t;]\s*["']?(?:real[_ -]?name|name|姓名)["']?(?:\s*[,，;\t].*|\s*)$/imu.test(text)) findings.add('POSSIBLE_ROSTER');
  if (path === 'server/.env.example' && /^[ \t]*(?:export[ \t]+)?[\w]*(?:password|passwd|secret|token|api_key|student_id|real_name|webhook_url)[ \t]*=[ \t]*[^\s#]/imu.test(text)) findings.add('POPULATED_ENV_TEMPLATE');
  return findings;
}

function approvedImage(path, bytes, approved) {
  if (!approved.has(path)) return false;
  const hasImageSignature = (path.endsWith('.png') && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
    || (/\.jpe?g$/u.test(path) && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')))
    || (path.endsWith('.webp') && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP')
    || (path.endsWith('.gif') && /^(?:GIF87a|GIF89a)$/u.test(bytes.subarray(0, 6).toString()));
  return hasImageSignature && approved.get(path) === createHash('sha256').update(bytes).digest('hex');
}

function scanSecrets(root, entries, executable) {
  const work = mkdtempSync(join(tmpdir(), 'campus-staged-secrets-'));
  try {
    const tree = join(work, 'tree');
    mkdirSync(tree);
    const seen = new Set();
    for (const entry of entries) {
      const parts = entry.path.split('/');
      if (parts.some((part) => !part || part === '.' || part === '..' || /[\\:\x00-\x1f<>"|?*]|[. ]$/u.test(part)
        || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]|\.git)(?:\.|$)/iu.test(part))) throw new Error('Unsafe staged path');
      const file = join(tree, ...parts);
      const key = entry.path.normalize('NFC').toLowerCase();
      if (seen.has(key)) throw new Error('Duplicate staged path');
      seen.add(key);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, readBlob(root, entry), { flag: 'wx', mode: 0o600 });
    }
    const config = join(work, 'rules.toml');
    const ignore = join(work, '.gitleaksignore');
    writeFileSync(config, '[extend]\nuseDefault = true\n');
    writeFileSync(ignore, '');
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GITLEAKS_')) delete env[key];
    const result = spawnSync(executable, ['dir', '--redact=100', '--no-banner', '--ignore-gitleaks-allow', '--exit-code=23',
      '--config', config, '--gitleaks-ignore-path', ignore, tree], { cwd: work, env, stdio: 'ignore', windowsHide: true });
    if (result.error || ![0, 23].includes(result.status)) throw new Error('Secret scanner failed');
    console.log(result.status === 23 ? '[secrets] Finding(s) detected. Details withheld.' : '[secrets] Staged bytes passed secret scanning.');
    return result.status === 23 ? 1 : 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function main() {
  const args = process.argv.slice(2);
  const showPaths = args.length === 1 && args[0] === '--show-paths' && !process.env.CI;
  const executable = args.length === 2 && args[0] === '--gitleaks' && isAbsolute(args[1]) ? args[1] : null;
  if (args.length && !showPaths && !executable) throw new Error('Invalid privacy check invocation');
  const root = utf8.decode(git(['rev-parse', '--show-toplevel'])).replace(/\r?\n$/u, '');
  const entries = entriesFromIndex(root);
  const approved = loadPolicy(root, entries);
  let count = 0;
  for (const [index, entry] of entries.entries()) {
    const report = (rule) => {
      count += 1;
      // Default output contains only a fixed rule identifier and index ordinal.
      const location = showPaths ? ` (${JSON.stringify(entry.path).replace(/[\u007f-\u009f\p{Cf}]/gu, '?')})` : '';
      console.log(`[privacy] ${rule}; staged entry ${index + 1}${location}`);
    };
    if (sensitivePath(entry.path)) report('SENSITIVE_PATH');
    else if (!['100644', '100755'].includes(entry.mode)) report('SYMLINK_OR_SUBMODULE');
    else if (blobSize(root, entry) > maxBlob) report('UNSCANNABLE_SIZE');
    else {
      const bytes = readBlob(root, entry);
      if (approvedImage(entry.path, bytes, approved)) continue;
      if (/\.(?:png|jpe?g|webp|gif|bmp|ico|tiff?)$/iu.test(entry.path) || bytes.includes(0)) {
        report('UNREVIEWED_BINARY');
        continue;
      }
      let text;
      try { text = utf8.decode(bytes); } catch { report('UNREVIEWED_ENCODING'); continue; }
      for (const finding of textFindings(text, entry.path)) report(finding);
    }
  }
  console.log(`[privacy] ${entries.length} staged entries checked; ${count} finding(s). Content redacted.`);
  if (count) process.exitCode = 1;
  else if (executable) process.exitCode = scanSecrets(root, entries, executable);
}

try {
  main();
} catch {
  console.error('[privacy] Check did not complete. Run from a valid Git worktree with no index conflicts and a valid staged allowlist. Diagnostics redacted.');
  process.exitCode = 2;
}
