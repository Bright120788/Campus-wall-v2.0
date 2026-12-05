import crypto from 'node:crypto';

export function nowIso() {
  return new Date().toISOString();
}

export function addDays(days) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function addMinutes(minutes) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function randomCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

const otpSecret = (process.env.EMAIL_OTP_SECRET?.length ?? 0) >= 32
  ? process.env.EMAIL_OTP_SECRET : crypto.randomBytes(32);

export function codeHash(code, salt) {
  return crypto.createHmac('sha256', otpSecret).update(JSON.stringify([salt, code])).digest('hex');
}

export function timingSafeStringEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function clientIp(req) {
  return (req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '').slice(0, 80);
}

export function userAgent(req) {
  return String(req.get('user-agent') || '').slice(0, 300);
}

export function avatarSeedFor(input) {
  return sha256(input).slice(0, 12);
}

export function excerptMarkdown(markdown, maxLength = 180) {
  const text = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_~`|]/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, '[公式]')
    .replace(/\$[^$\n]*\$/g, '[公式]')
    .replace(/\\\[[\s\S]*?\\\]/g, '[公式]')
    .replace(/\\\([\s\S]*?\\\)/g, '[公式]')
    .replace(/\$+/g, ' ')
    .replace(/&[a-zA-Z#0-9]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength).trimEnd()}…` : text;
}

export function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const normalized = [];
  for (const raw of tags) {
    const name = String(raw || '').replace(/^#/, '').trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase('zh-CN');
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(name.slice(0, 16));
    if (normalized.length >= 5) break;
  }
  return normalized;
}

export function parsePositiveInt(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

export function pagination(query, { defaultLimit = 10, maxLimit = 50 } = {}) {
  const page = parsePositiveInt(query.page, 1, 10_000);
  const pageSize = parsePositiveInt(query.pageSize, defaultLimit, maxLimit);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function detailJson(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value.slice(0, 4000);
  try {
    return JSON.stringify(value).slice(0, 4000);
  } catch {
    return null;
  }
}

export function csvEscape(value) {
  const raw = String(value ?? '');
  const str = /^(?:[\t\r\n]|[\s\u200b\uFEFF]*[=+\-@＝＋－＠])/u.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(str) ? `"${str.replaceAll('"', '""')}"` : str;
}
