import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { ApiError } from '../errors.js';
import { rateLimit, requireActive, requireAuth } from '../security.js';
import { canReadUpload, getUpload, saveUpload, uploadPath, UPLOAD_ID_PATTERN, USER_UPLOAD_PURPOSES } from '../uploads.js';

export const uploadsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.uploads.maxBytes, files: 1, fields: 0, parts: 2, fieldNameSize: 32, headerPairs: 16 },
});

function noStore(_req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  next();
}

function checkPurpose(req, _res, next) {
  const purpose = req.query.purpose ?? 'post';
  if (!USER_UPLOAD_PURPOSES.includes(purpose)) {
    throw new ApiError(400, 'INVALID_UPLOAD_PURPOSE', '上传用途无效。');
  }
  req.uploadPurpose = purpose;
  next();
}

let activeUploads = 0;
const MAX_ACTIVE_UPLOADS = 8;
function acquireUploadSlot(_req, res, next) {
  if (activeUploads >= MAX_ACTIVE_UPLOADS) {
    throw new ApiError(429, 'UPLOAD_BUSY', '上传请求过多，请稍后再试。');
  }
  activeUploads++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeUploads--;
  };
  res.once('finish', release);
  res.once('close', release);
  next();
}

uploadsRouter.post(
  '/uploads',
  noStore,
  requireAuth,
  requireActive,
  rateLimit({ windowMs: 10 * 60_000, max: 40, key: (req) => req.auth.user.id, message: '上传过于频繁，请稍后再试。' }),
  checkPurpose,
  acquireUploadSlot,
  upload.single('file'),
  async (req, res) => {
    if (!req.file) throw new ApiError(400, 'FILE_REQUIRED', '请选择要上传的图片。');
    const saved = await saveUpload({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      ownerId: req.auth.user.id,
      purpose: req.uploadPurpose,
    });
    res.status(201).json({
      id: saved.id,
      url: `/api/files/${saved.id}`,
      mime: saved.mime,
      size: saved.size,
    });
  },
);

uploadsRouter.get('/files/:id', noStore, requireAuth, async (req, res, next) => {
  const notFound = () => new ApiError(404, 'FILE_NOT_FOUND', '图片不存在。');
  if (!UPLOAD_ID_PATTERN.test(req.params.id)) throw notFound();
  const item = getUpload(req.params.id);
  if (!canReadUpload(item, req.auth.user)) throw notFound();
  const file = uploadPath(item);
  if (!file) throw notFound();

  // Don't serve a substituted symlink, directory, or mismatched on-disk file.
  const stat = await fs.promises.lstat(file, { throwIfNoEntry: false }).catch((error) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!stat?.isFile() || stat.size !== item.size) throw notFound();
  // Re-evaluate after the asynchronous filesystem check in case moderation ran meanwhile.
  const current = getUpload(req.params.id);
  if (!canReadUpload(current, req.auth.user) || uploadPath(current) !== file || current.size !== stat.size) throw notFound();

  res.set({
    'Content-Type': current.mime,
    'Content-Disposition': `inline; filename="${current.stored_name}"`,
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  });
  res.sendFile(path.basename(file), { root: path.dirname(file), cacheControl: false, lastModified: false, acceptRanges: false }, (error) => {
    if (!error || error.code === 'ECONNABORTED' || error.syscall === 'write') return;
    if (!res.headersSent) {
      res.removeHeader('Content-Type');
      res.removeHeader('Content-Disposition');
    }
    next(error.status === 404 ? notFound() : error);
  });
});
