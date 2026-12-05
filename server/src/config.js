import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = fileURLToPath(new URL('..', import.meta.url));

function bool(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const dataDir = path.resolve(process.env.DATA_DIR || path.join(serverRoot, 'data'));
const appOrigins = (process.env.APP_ORIGINS ||
  (isProduction ? '' : 'http://localhost:5173,http://127.0.0.1:5173'))
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const host = process.env.HOST || (isProduction ? '127.0.0.1' : '0.0.0.0');
const trustProxy = bool(process.env.TRUST_PROXY);

function parseHttpUrl(value, httpsOnly) {
  try {
    if (!/^https?:\/\//i.test(value) || /[\\\s]/.test(value)) return null;
    const url = new URL(value);
    if (url.username || url.password || url.hash) return null;
    if (url.protocol === 'https:' || (!httpsOnly && url.protocol === 'http:')) return url;
  } catch {
    // Invalid URLs never enable a feature.
  }
  return null;
}

if (isProduction) {
  if (!appOrigins.length || appOrigins.some((origin) =>
    origin.includes('*') || parseHttpUrl(origin, true)?.origin !== origin)) {
    throw new Error('Production APP_ORIGINS must list exact HTTPS origins (no paths, trailing slash, credentials, or wildcard).');
  }
  if (!bool(process.env.COOKIE_SECURE, true)) {
    throw new Error('Production requires COOKIE_SECURE=true.');
  }
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('Production requires TLS certificate verification.');
  }
  if (trustProxy && !['127.0.0.1', '::1'].includes(host)) {
    throw new Error('TRUST_PROXY=true in production requires loopback HOST (127.0.0.1 or ::1).');
  }
}

const requestedMailMode = process.env.MAIL_MODE || (isProduction ? 'disabled' : 'console');
const webhookUrl = parseHttpUrl(process.env.MAIL_WEBHOOK_URL || '', isProduction);
const mailMode = requestedMailMode === 'webhook' && webhookUrl ? 'webhook' :
  !isProduction && requestedMailMode === 'console' ? 'console' : 'disabled';

export const config = {
  nodeEnv,
  isProduction,
  port: int(process.env.PORT, 3081),
  host,
  serverRoot,
  dataDir,
  dbPath: path.resolve(process.env.DB_PATH || path.join(dataDir, 'campus-wall.db')),
  uploadDir: path.resolve(process.env.UPLOAD_DIR || path.join(dataDir, 'uploads')),
  webDist: path.resolve(process.env.WEB_DIST || path.join(serverRoot, '..', 'web', 'dist')),
  appName: '十一校园墙',
  schoolName: '北京市十一学校',
  appOrigins,
  cookieName: process.env.SESSION_COOKIE || 'bnds_wall_sid',
  cookieSecure: isProduction || bool(process.env.COOKIE_SECURE),
  trustProxy,
  sessionTtlDays: int(process.env.SESSION_TTL_DAYS, 7),
  seedDemo: !isProduction && bool(process.env.SEED_DEMO, true),
  rateLimitEnabled: isProduction || bool(process.env.RATE_LIMIT_ENABLED, true),
  admin: {
    nickname: process.env.ADMIN_NICKNAME?.trim() || 'admin',
    password: process.env.ADMIN_PASSWORD || (isProduction ? '' : 'password'),
    studentId: process.env.ADMIN_STUDENT_ID?.trim() || (isProduction ? '' : 'DEMO0000'),
    realName: process.env.ADMIN_REAL_NAME?.trim() || (isProduction ? '' : '演示管理员'),
  },
  mail: {
    mode: mailMode,
    webhookUrl: mailMode === 'webhook' ? webhookUrl.href : '',
    webhookToken: process.env.MAIL_WEBHOOK_TOKEN || '',
    available: mailMode !== 'disabled',
    devCodes: !isProduction && mailMode !== 'disabled' && bool(process.env.DEV_EMAIL_CODES, true),
  },
  moderation: {
    enabled: bool(process.env.MODERATION_ENABLED, false),
    endpoint: process.env.QWEN_GUARD_ENDPOINT || '',
    apiKey: process.env.QWEN_GUARD_API_KEY || '',
    model: process.env.QWEN_GUARD_MODEL || 'Qwen3Guard-Gen-8B',
  },
  uploads: {
    maxBytes: int(process.env.UPLOAD_MAX_BYTES, 5 * 1024 * 1024),
    reportMaxImages: 3,
  },
  rateLimits: {
    loginWindowMs: 10 * 60 * 1000,
    loginMax: 12,
    emailWindowMs: 10 * 60 * 1000,
    emailMax: 6,
    registerWindowMs: 60 * 60 * 1000,
    registerMax: 20,
    postWindowMs: 10 * 60 * 1000,
    postMax: 12,
    commentWindowMs: 10 * 60 * 1000,
    commentMax: 30,
    reportWindowMs: 60 * 60 * 1000,
    reportMax: 15,
    appealWindowMs: 60 * 60 * 1000,
    appealMax: 5,
  },
};

export const DISCLAIMER = {
  short:
    '十一校园墙是由学生自发维护的交流空间，并非北京市十一学校官方平台。内容由用户发布，请遵守法律法规与社区公约。',
  full: [
    '十一校园墙（下称“本站”）是由学生自发搭建和维护的校园交流项目，与北京市十一学校及其任何部门没有隶属或授权关系，不代表学校官方立场。',
    '本站内容由注册用户自行发布，仅代表发布者个人观点。本站不保证用户内容的真实性、准确性或完整性，也不构成任何形式的建议。',
    '请勿发布侵犯他人隐私、侮辱诽谤、违法有害或泄露考试与内部管理信息的内容。管理员可依据社区公约对内容进行删除或设为仅自己可见，并视情况对账号作出禁言、封禁处理。',
    '本站仅在实现校园墙功能所必需的范围内保存学号、姓名、昵称、邮箱及操作日志，不向普通用户公开展示真实姓名、学号和邮箱。举报与申诉材料仅管理员可见。',
    '如你发现不当内容或认为自己的学号被冒用，请使用站内举报 / 申诉功能联系管理员。本站保留在不事先通知的情况下调整功能与规则的权利。',
  ],
};
