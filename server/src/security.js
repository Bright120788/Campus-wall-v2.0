import { config } from './config.js';
import { getDb } from './db.js';
import { ApiError } from './errors.js';
import {
  addDays,
  clientIp,
  detailJson,
  nowIso,
  randomToken,
  sha256,
  timingSafeStringEqual,
  userAgent,
} from './utils.js';

const PUBLIC_UNSAFE_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/register/precheck',
  '/api/auth/register',
  '/api/auth/register/verify',
  '/api/auth/register/resend',
  '/api/auth/email/send',
  '/api/auth/email/verify',
  '/api/appeals',
]);

export function mapSessionUser(row) {
  return {
    id: Number(row.id),
    studentId: row.student_id,
    realName: row.real_name,
    nickname: row.nickname,
    role: row.role,
    status: row.status,
    email: row.email,
    emailVerified: Boolean(row.email_verified),
    avatarSeed: row.avatar_seed,
    avatarId: row.avatar_id ?? null,
    createdAt: row.created_at,
  };
}

export function publicUser(row) {
  return {
    id: Number(row.id),
    nickname: row.nickname,
    avatarSeed: row.avatar_seed,
    avatarId: row.avatar_id ?? null,
    role: row.role,
  };
}

export function optionalAuth(req, _res, next) {
  const raw = req.cookies?.[config.cookieName];
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(raw)) {
    req.auth = null;
    return next();
  }
  const db = getDb();
  const tokenHash = sha256(raw);
  const row = db
    .prepare(
      `SELECT u.id, u.student_id, u.real_name, u.nickname, u.role, u.status, u.email,
              u.email_verified, u.avatar_seed, u.avatar_id, u.created_at, s.csrf_token, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`,
    )
    .get(tokenHash);

  if (!row) {
    req.auth = null;
    return next();
  }

  if (new Date(row.expires_at).getTime() <= Date.now() || row.status === 'banned') {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    req.auth = null;
    return next();
  }

  req.auth = {
    user: mapSessionUser(row),
    session: {
      tokenHash,
      csrfToken: row.csrf_token,
      expiresAt: row.expires_at,
    },
  };
  return next();
}

export function requireAuth(req, _res, next) {
  if (!req.auth?.user) {
    throw new ApiError(401, 'UNAUTHENTICATED', '请先登录后再继续。');
  }
  next();
}

export function requireAdmin(req, _res, next) {
  if (!req.auth?.user) {
    throw new ApiError(401, 'UNAUTHENTICATED', '请先登录后再继续。');
  }
  if (req.auth.user.role !== 'admin') {
    throw new ApiError(403, 'FORBIDDEN', '该操作仅限管理员。');
  }
  next();
}

export function requireActive(req, _res, next) {
  if (!req.auth?.user) {
    throw new ApiError(401, 'UNAUTHENTICATED', '请先登录后再继续。');
  }
  if (req.auth.user.status === 'muted') {
    throw new ApiError(403, 'MUTED', '该账号当前处于禁言状态，暂时无法发布或互动。');
  }
  if (req.auth.user.status === 'banned') {
    throw new ApiError(403, 'BANNED', '该账号已被封禁。');
  }
  next();
}

export function csrfProtect(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!req.auth?.user) return next();
  if (PUBLIC_UNSAFE_PATHS.has(req.path)) return next();
  const token = req.get('x-csrf-token');
  if (!token || !timingSafeStringEqual(token, req.auth.session.csrfToken)) {
    throw new ApiError(403, 'CSRF_INVALID', '安全校验失败，请刷新页面后重试。');
  }
  return next();
}

export function originGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next(); // Non-browser clients (and same-origin form posts) may omit it.

  const requestOrigin = `${req.protocol}://${req.get('host')}`;
  const allowed = config.appOrigins.includes(origin) || (!config.isProduction && origin === requestOrigin);
  const localDev =
    !config.isProduction &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (!allowed && !localDev) {
    throw new ApiError(403, 'ORIGIN_BLOCKED', '请求来源不被允许。');
  }
  return next();
}

export function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (config.isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
  }
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
}

export function setSessionCookie(res, rawToken, remember = false) {
  res.cookie(config.cookieName, rawToken, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    ...(remember ? { maxAge: 30 * 24 * 60 * 60 * 1000 } : {}),
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
  });
}

export function createSession(req, res, userId, remember = false) {
  const db = getDb();
  destroyCurrentSession(req);
  const rawToken = randomToken(32);
  const csrfToken = randomToken(32);
  const now = nowIso();
  db.prepare(
    `INSERT INTO sessions
      (token_hash, user_id, csrf_token, created_at, expires_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    sha256(rawToken),
    userId,
    csrfToken,
    now,
    addDays(remember ? 30 : 1),
    clientIp(req),
    userAgent(req),
  );
  const oldSessions = db
    .prepare(
      `SELECT token_hash FROM sessions
        WHERE user_id = ? ORDER BY created_at DESC LIMIT -1 OFFSET 10`,
    )
    .all(userId);
  for (const session of oldSessions) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.token_hash);
  }
  setSessionCookie(res, rawToken, remember);
  return csrfToken;
}

export function destroyCurrentSession(req) {
  if (!req.auth?.session?.tokenHash) return;
  getDb()
    .prepare('DELETE FROM sessions WHERE token_hash = ?')
    .run(req.auth.session.tokenHash);
}

export function destroyUserSessions(userId) {
  getDb().prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function audit(req, action, targetType = null, targetId = null, detail = null, actorOverride = null) {
  const db = getDb();
  const actor = actorOverride || req.auth?.user;
  if (!actor) {
    throw new Error('Cannot audit an operation without an actor');
  }
  db.prepare(
    `INSERT INTO audit_logs
      (actor_user_id, actor_nickname, actor_real_name, actor_student_id, action,
       target_type, target_id, detail, ip, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    actor.id ?? null,
    actor.nickname || '未登录访客',
    actor.realName || actor.real_name || '',
    actor.studentId || actor.student_id || '',
    action,
    targetType,
    targetId === undefined || targetId === null ? null : String(targetId),
    detailJson(detail),
    clientIp(req),
    userAgent(req),
    nowIso(),
  );
}

const buckets = new Map();
if (typeof setInterval === 'function') {
  const timer = setInterval(() => {
    const now = Date.now();
    for (const scope of buckets.values()) {
      for (const [key, bucket] of scope) {
        if (bucket.resetAt <= now) scope.delete(key);
      }
    }
  }, 10 * 60 * 1000);
  timer.unref?.();
}

export function rateLimit({ windowMs, max, key, namespace = Symbol(), message = '操作过于频繁，请稍后再试。' }) {
  if (!buckets.has(namespace)) buckets.set(namespace, new Map());
  const scope = buckets.get(namespace);
  return (req, res, next) => {
    if (!config.rateLimitEnabled) return next();
    const identity = key ? key(req) : clientIp(req);
    const bucketKey = String(identity);
    const now = Date.now();
    let bucket = scope.get(bucketKey);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      if (!scope.has(bucketKey) && scope.size >= 10_000) {
        throw new ApiError(429, 'RATE_LIMITED', message);
      }
      scope.set(bucketKey, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      throw new ApiError(429, 'RATE_LIMITED', message, { retryAfter });
    }
    next();
  };
}

export function resetRateLimits() {
  for (const scope of buckets.values()) scope.clear();
}
