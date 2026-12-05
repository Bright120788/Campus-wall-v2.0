import { Router } from 'express';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { ApiError } from '../errors.js';
import { sendVerificationCode } from '../mailer.js';
import { hashPassword, verifyPassword } from '../password.js';
import {
  audit,
  clearSessionCookie,
  createSession,
  destroyCurrentSession,
  rateLimit,
  requireAuth,
} from '../security.js';
import { avatarSeedFor, addMinutes, codeHash, nowIso, randomCode, randomToken, sha256, timingSafeStringEqual } from '../utils.js';
import {
  emailSendSchema,
  emailVerifySchema,
  loginSchema,
  precheckSchema,
  registerSchema,
  registerVerifySchema,
  draftTokenSchema,
  validate,
} from '../validation.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: config.rateLimits.loginWindowMs,
  max: config.rateLimits.loginMax,
  message: '登录尝试过于频繁，请稍后再试。',
});
const emailLimiter = rateLimit({
  windowMs: config.rateLimits.emailWindowMs,
  max: config.rateLimits.emailMax,
  message: '验证码发送过于频繁，请稍后再试。',
});
const registerLimiter = rateLimit({
  windowMs: config.rateLimits.registerWindowMs,
  max: config.rateLimits.registerMax,
  message: '注册尝试过于频繁，请稍后再试。',
});

const verifyLimiter = rateLimit({ windowMs: 10 * 60_000, max: 60 });
const accountLoginLimiter = rateLimit({ windowMs: 10 * 60_000, max: 20,
  key: (req) => String(req.body?.nickname ?? '').trim().slice(0, 40).toLowerCase(),
});

function requireMail(_req, _res, next) {
  if (!config.mail.available) throw new ApiError(503, 'MAIL_UNAVAILABLE', '本站暂未开启邮箱验证，请使用昵称和密码或跳过邮箱绑定。');
  next();
}

function selfUser(row) {
  return {
    id: Number(row.id),
    nickname: row.nickname,
    role: row.role,
    status: row.status,
    email: row.email || null,
    emailVerified: Boolean(row.email_verified),
    avatarSeed: row.avatar_seed,
    avatarId: row.avatar_id ?? null,
    createdAt: row.created_at,
    studentId: row.student_id,
    realName: row.real_name,
  };
}

function findUserByNickname(nickname) {
  return getDb().prepare('SELECT * FROM users WHERE nickname = ?').get(nickname);
}

function findUserByEmail(email) {
  return getDb()
    .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE')
    .get(email);
}

function studentInRoster(studentId, realName) {
  return getDb()
    .prepare('SELECT student_id, name FROM students WHERE student_id = ? AND name = ?')
    .get(studentId, realName);
}

function assertAvailable(data, { email = null } = {}) {
  if (!studentInRoster(data.studentId, data.realName)) {
    throw new ApiError(
      422,
      'ROSTER_MISMATCH',
      '学号与姓名未匹配到在校学生名单，请核对后重试。',
    );
  }
  const db = getDb();
  const existingStudent = db
    .prepare('SELECT id FROM users WHERE student_id = ?')
    .get(data.studentId);
  if (existingStudent) {
    throw new ApiError(409, 'STUDENT_TAKEN', '该学号已经完成注册。', {
      canAppeal: true,
    });
  }
  const existingNickname = db
    .prepare('SELECT id FROM users WHERE nickname = ?')
    .get(data.nickname);
  if (existingNickname) {
    throw new ApiError(409, 'NICKNAME_TAKEN', '这个昵称已经被使用了，换一个吧。');
  }
  if (email) {
    const existingEmail = findUserByEmail(email);
    if (existingEmail) {
      throw new ApiError(409, 'EMAIL_TAKEN', '该邮箱已绑定其他账号。');
    }
  }
}

function loginResponse(req, res, row, remember = false) {
  const csrfToken = createSession(req, res, Number(row.id), remember);
  return { user: selfUser(row), csrfToken };
}

function logAuth(req, userRow, action, detail) {
  audit(req, action, 'session', null, detail, {
    id: Number(userRow.id),
    nickname: userRow.nickname,
    realName: userRow.real_name,
    studentId: userRow.student_id,
  });
}

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({
    user: {
      id: req.auth.user.id,
      nickname: req.auth.user.nickname,
      role: req.auth.user.role,
      status: req.auth.user.status,
      email: req.auth.user.email || null,
      emailVerified: req.auth.user.emailVerified,
      avatarSeed: req.auth.user.avatarSeed,
      avatarId: req.auth.user.avatarId,
      createdAt: req.auth.user.createdAt,
      studentId: req.auth.user.studentId,
      realName: req.auth.user.realName,
    },
    csrfToken: req.auth.session.csrfToken,
  });
});

authRouter.post('/register/precheck', registerLimiter, (req, res) => {
  const data = validate(precheckSchema, req.body);
  assertAvailable(data);
  if (findUserByNickname(data.nickname)) {
    throw new ApiError(409, 'NICKNAME_TAKEN', '这个昵称已经被使用了，换一个吧。');
  }
  res.json({ ok: true });
});

authRouter.post('/register', registerLimiter, async (req, res) => {
  const data = validate(registerSchema, req.body);
  const email = data.email ? data.email.toLowerCase() : null;
  assertAvailable(data, { email });
  if (email && !config.mail.available) throw new ApiError(503, 'MAIL_UNAVAILABLE', '本站暂未开启邮箱验证，请留空邮箱。');

  const db = getDb();
  if (!email) {
    const passwordHash = await hashPassword(data.password);
    const createdAt = nowIso();
    let userId;
    db.exec('BEGIN');
    try {
      assertAvailable(data);
      const result = db
        .prepare(
          `INSERT INTO users
            (student_id, real_name, nickname, password_hash, email, email_verified, role, status, avatar_seed, created_at, last_login_at)
           VALUES (?, ?, ?, ?, NULL, 0, 'user', 'active', ?, ?, ?)`,
        )
        .run(
          data.studentId,
          data.realName,
          data.nickname,
          passwordHash,
          avatarSeedFor(data.nickname),
          createdAt,
          createdAt,
        );
      userId = Number(result.lastInsertRowid);
      audit(
        req,
        'user.register',
        'user',
        userId,
        { nickname: data.nickname, emailBound: false },
        {
          id: userId,
          nickname: data.nickname,
          realName: data.realName,
          studentId: data.studentId,
        },
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    const payload = loginResponse(req, res, row);
    logAuth(req, row, 'user.login', { method: 'password', afterRegistration: true });
    return res.status(201).json({
      requiresEmailVerification: false,
      ...payload,
    });
  }

  const draftId = randomToken(12);
  const draftToken = randomToken(32);
  const code = randomCode();
  const createdAt = nowIso();
  const expiresAt = addMinutes(10);
  const passwordHash = await hashPassword(data.password);

  assertAvailable(data, { email });
  db.prepare('DELETE FROM registration_drafts WHERE student_id = ?').run(data.studentId);
  db.prepare(
    `INSERT INTO registration_drafts
      (id, token_hash, student_id, real_name, nickname, password_hash, email, code_hash,
       expires_at, attempts, max_attempts, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 5, ?)`,
  ).run(
    draftId,
    sha256(draftToken),
    data.studentId,
    data.realName,
    data.nickname,
    passwordHash,
    email,
    codeHash(code, draftId),
    expiresAt,
    createdAt,
  );

  try {
    await sendVerificationCode({ to: email, code, purpose: 'register', expiresMinutes: 10 });
  } catch (error) {
    db.prepare('DELETE FROM registration_drafts WHERE id = ?').run(draftId);
    console.error('[register] mail delivery failed:', error.message);
    throw new ApiError(503, 'MAIL_UNAVAILABLE', '邮箱验证服务暂时不可用，请留空邮箱完成注册。');
  }

  return res.status(201).json({
    requiresEmailVerification: true,
    draftToken,
    expiresAt,
    email,
    ...(config.mail.devCodes ? { devCode: code } : {}),
  });
});

authRouter.post('/register/verify', verifyLimiter, requireMail, async (req, res) => {
  const data = validate(registerVerifySchema, req.body);
  const db = getDb();
  const draft = db
    .prepare('SELECT * FROM registration_drafts WHERE token_hash = ?')
    .get(sha256(data.draftToken));
  if (!draft) {
    throw new ApiError(400, 'DRAFT_NOT_FOUND', '注册信息已失效，请重新发起注册。');
  }
  if (new Date(draft.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM registration_drafts WHERE id = ?').run(draft.id);
    throw new ApiError(400, 'CODE_EXPIRED', '验证码已过期，请重新发送。');
  }
  if (draft.attempts >= draft.max_attempts) {
    throw new ApiError(429, 'CODE_INVALIDATED', '验证码错误次数过多，已失效，请重新发送。');
  }

  const expected = codeHash(data.code, draft.id);
  if (!timingSafeStringEqual(expected, draft.code_hash)) {
    const attempts = draft.attempts + 1;
    db.prepare('UPDATE registration_drafts SET attempts = ? WHERE id = ?').run(
      attempts,
      draft.id,
    );
    if (attempts >= draft.max_attempts) {
      throw new ApiError(429, 'CODE_INVALIDATED', '验证码错误次数过多，已失效，请重新发送。', {
        attemptsLeft: 0,
      });
    }
    throw new ApiError(400, 'CODE_INVALID', '验证码不正确，请再试一次。', {
      attemptsLeft: draft.max_attempts - attempts,
    });
  }

  assertAvailable(
    {
      studentId: draft.student_id,
      realName: draft.real_name,
      nickname: draft.nickname,
    },
    { email: draft.email },
  );

  let userId;
  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `INSERT INTO users
          (student_id, real_name, nickname, password_hash, email, email_verified, role, status,
           avatar_seed, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, 1, 'user', 'active', ?, ?, ?)`,
      )
      .run(
        draft.student_id,
        draft.real_name,
        draft.nickname,
        draft.password_hash,
        draft.email.toLowerCase(),
        avatarSeedFor(draft.nickname),
        nowIso(),
        nowIso(),
      );
    userId = Number(result.lastInsertRowid);
    db.prepare('DELETE FROM registration_drafts WHERE id = ?').run(draft.id);
    audit(
      req,
      'user.register',
      'user',
      userId,
      { nickname: draft.nickname, emailBound: true },
      {
        id: userId,
        nickname: draft.nickname,
        realName: draft.real_name,
        studentId: draft.student_id,
      },
    );
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  const payload = loginResponse(req, res, row);
  logAuth(req, row, 'user.login', { method: 'password', afterRegistration: true });
  res.status(201).json({ requiresEmailVerification: false, ...payload });
});

authRouter.post('/register/resend', emailLimiter, requireMail, async (req, res) => {
  const data = validate(draftTokenSchema, req.body);
  const db = getDb();
  const draft = db
    .prepare('SELECT * FROM registration_drafts WHERE token_hash = ?')
    .get(sha256(data.draftToken));
  if (!draft) {
    throw new ApiError(400, 'DRAFT_NOT_FOUND', '注册信息已失效，请重新发起注册。');
  }
  const code = randomCode();
  const expiresAt = addMinutes(10);
  db.prepare(
    'UPDATE registration_drafts SET code_hash = ?, expires_at = ?, attempts = 0 WHERE id = ?',
  ).run(codeHash(code, draft.id), expiresAt, draft.id);
  try {
    await sendVerificationCode({
      to: draft.email,
      code,
      purpose: 'register',
      expiresMinutes: 10,
    });
  } catch (error) {
    console.error('[register] resend failed:', error.message);
    throw new ApiError(503, 'MAIL_UNAVAILABLE', '邮箱验证服务暂时不可用，请稍后再试。');
  }
  res.json({
    sent: true,
    expiresAt,
    ...(config.mail.devCodes ? { devCode: code } : {}),
  });
});

authRouter.post('/login', loginLimiter, accountLoginLimiter, (req, res) => {
  const data = validate(loginSchema, req.body);
  const row = findUserByNickname(data.nickname);
  if (!row) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', '昵称或密码不正确。');
  }
  return verifyPassword(data.password, row.password_hash).then((valid) => {
    if (!valid) throw new ApiError(401, 'INVALID_CREDENTIALS', '昵称或密码不正确。');
    const fresh = findUserByNickname(data.nickname);
    if (!fresh || fresh.id !== row.id || fresh.password_hash !== row.password_hash) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', '昵称或密码不正确。');
    }
    Object.assign(row, fresh);
    if (row.status === 'banned') {
      throw new ApiError(403, 'BANNED', '该账号已被封禁，如有疑问请联系管理员。');
    }
    const now = nowIso();
    getDb().prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, row.id);
    row.last_login_at = now;
    const payload = loginResponse(req, res, row, data.remember);
    logAuth(req, row, 'user.login', {
      method: 'password',
      remember: data.remember,
      area: row.role === 'admin' ? 'admin' : 'site',
    });
    res.json(payload);
  });
});

authRouter.post('/email/send', emailLimiter, requireMail, async (req, res) => {
  const data = validate(emailSendSchema, req.body);
  const email = data.email.toLowerCase();
  const row = findUserByEmail(email);
  if (row && row.status !== 'banned' && row.email_verified) {
    const code = randomCode();
    const id = randomToken(12);
    const now = nowIso();
    const expiresAt = addMinutes(10);
    getDb()
      .prepare(
        `DELETE FROM login_codes WHERE user_id = ? AND consumed_at IS NULL`,
      )
      .run(row.id);
    getDb()
      .prepare(
        `INSERT INTO login_codes
          (id, user_id, email, code_hash, expires_at, attempts, max_attempts, created_at)
         VALUES (?, ?, ?, ?, ?, 0, 5, ?)`,
      )
      .run(id, row.id, email, codeHash(code, id), expiresAt, now);
    try {
      await sendVerificationCode({ to: email, code, purpose: 'login', expiresMinutes: 10 });
    } catch (error) {
      getDb().prepare('DELETE FROM login_codes WHERE id = ?').run(id);
      console.error('[login] mail delivery failed:', error.message);
      throw new ApiError(503, 'MAIL_UNAVAILABLE', '邮箱验证服务暂时不可用，请使用昵称和密码登录。');
    }
    return res.json({
      sent: true,
      expiresIn: 600,
      ...(config.mail.devCodes ? { devCode: code } : {}),
    });
  }
  return res.json({ sent: true, expiresIn: 600 });
});

authRouter.post('/email/verify', verifyLimiter, requireMail, async (req, res) => {
  const data = validate(emailVerifySchema, req.body);
  const email = data.email.toLowerCase();
  const db = getDb();
  const codeRow = db
    .prepare(
      `SELECT lc.*, u.nickname, u.real_name, u.student_id, u.status, u.email_verified,
              u.role, u.avatar_seed, u.created_at, u.email
         FROM login_codes lc
         JOIN users u ON u.id = lc.user_id
        WHERE lc.email = ? COLLATE NOCASE AND lc.consumed_at IS NULL
        ORDER BY lc.created_at DESC LIMIT 1`,
    )
    .get(email);

  if (!codeRow) {
    throw new ApiError(400, 'CODE_INVALID', '验证码不正确或已失效。');
  }
  if (new Date(codeRow.expires_at).getTime() <= Date.now()) {
    throw new ApiError(400, 'CODE_EXPIRED', '验证码已过期，请重新发送。');
  }
  if (codeRow.attempts >= codeRow.max_attempts) {
    throw new ApiError(429, 'CODE_INVALIDATED', '验证码错误次数过多，已失效，请重新发送。');
  }
  if (!timingSafeStringEqual(codeHash(data.code, codeRow.id), codeRow.code_hash)) {
    const attempts = codeRow.attempts + 1;
    db.prepare('UPDATE login_codes SET attempts = ? WHERE id = ?').run(attempts, codeRow.id);
    if (attempts >= codeRow.max_attempts) {
      throw new ApiError(429, 'CODE_INVALIDATED', '验证码错误次数过多，已失效，请重新发送。', {
        attemptsLeft: 0,
      });
    }
    throw new ApiError(400, 'CODE_INVALID', '验证码不正确，请再试一次。', {
      attemptsLeft: codeRow.max_attempts - attempts,
    });
  }
  if (codeRow.status === 'banned') {
    throw new ApiError(403, 'BANNED', '该账号已被封禁，如有疑问请联系管理员。');
  }

  db.prepare('UPDATE login_codes SET consumed_at = ? WHERE id = ?').run(nowIso(), codeRow.id);
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), codeRow.user_id);
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(codeRow.user_id);
  const payload = loginResponse(req, res, userRow, data.remember);
  logAuth(req, userRow, 'user.login', { method: 'email_otp', remember: data.remember });
  res.json(payload);
});

authRouter.post('/logout', requireAuth, (req, res) => {
  audit(req, 'user.logout', 'session', null, { role: req.auth.user.role });
  destroyCurrentSession(req);
  clearSessionCookie(res);
  res.json({ ok: true });
});
