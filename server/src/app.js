import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { campusServicesRouter } from './campus-services.js';
import { config, DISCLAIMER } from './config.js';
import { errorBody } from './errors.js';
import { marketRouter } from './market.js';
import { notify, socialRouter } from './social.js';
import { postAppealRouter } from './routes/post-appeals.js';
import { moderationStatus } from './moderation.js';
import { adminRouter } from './routes/admin.js';
import { appealsRouter } from './routes/appeals.js';
import { authRouter } from './routes/auth.js';
import { contentRouter } from './routes/content.js';
import { uploadsRouter } from './routes/uploads.js';
import { usersRouter } from './routes/users.js';
import {
  csrfProtect,
  optionalAuth,
  originGuard,
  securityHeaders,
} from './security.js';

function corsOptions() {
  const allowed = new Set(config.appOrigins);
  return {
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (allowed.has(origin)) return callback(null, true);
      if (
        !config.isProduction &&
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
      ) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  };
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ? 'loopback' : false);

  app.use(securityHeaders);
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });
  app.use(cors(corsOptions()));
  app.use(originGuard);
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());
  app.use(optionalAuth);
  app.use(csrfProtect);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.get('/api/meta', (_req, res) => {
    res.json({
      appName: config.appName,
      schoolName: config.schoolName,
      disclaimer: DISCLAIMER,
      moderation: moderationStatus(),
      features: {
        emailWebhook: config.mail.available && config.mail.mode === 'webhook',
        emailEnabled: Boolean(config.mail.available),
        demoAccounts: !config.isProduction && config.seedDemo,
        devEmailCodes: config.mail.devCodes,
      },
      uploads: {
        maxBytes: config.uploads.maxBytes,
        reportMaxImages: config.uploads.reportMaxImages,
      },
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/appeals', appealsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/market', marketRouter({ notify }));
  app.use('/api/campus-services', campusServicesRouter);
  app.use('/api', postAppealRouter);
  app.use('/api', socialRouter);
  app.use('/api', contentRouter);
  app.use('/api', usersRouter);
  app.use('/api', uploadsRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json(errorBody(404, 'NOT_FOUND', '接口不存在。'));
  });

  const hasBuild = fs.existsSync(path.join(config.webDist, 'index.html'));
  if (hasBuild) {
    app.use(
      express.static(config.webDist, {
        index: false,
        maxAge: config.isProduction ? '1h' : 0,
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(config.webDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(200)
        .type('text/plain; charset=utf-8')
        .send(
          '十一校园墙 API 正在运行。开发模式请访问 http://localhost:5173，或先执行 npm run build 生成前端。',
        );
    });
  }

  app.use((error, req, res, _next) => {
    if (res.headersSent) return _next(error);
    if (error?.name === 'MulterError') {
      const message =
        error.code === 'LIMIT_FILE_SIZE'
          ? `图片不能超过 ${Math.floor(config.uploads.maxBytes / 1024 / 1024)} MB。`
          : '图片上传失败，请重试。';
      return res.status(413).json(errorBody(413, 'UPLOAD_ERROR', message));
    }
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json(errorBody(400, 'INVALID_JSON', '请求内容格式不正确。'));
    }
    if (error?.type === 'entity.too.large') {
      return res.status(413).json(errorBody(413, 'PAYLOAD_TOO_LARGE', '请求内容过大。'));
    }
    if (error?.status && error?.code) {
      return res
        .status(error.status)
        .json(errorBody(error.status, error.code, error.message, error.details));
    }
    console.error(`[api] ${req.method}`, error?.name, error?.code);
    return res.status(500).json(errorBody(500, 'INTERNAL_ERROR', '服务器开小差了，请稍后再试。'));
  });

  return app;
}
