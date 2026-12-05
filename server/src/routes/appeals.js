import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../config.js';
import { getDb } from '../db.js';
import { ApiError } from '../errors.js';
import { audit, rateLimit } from '../security.js';
import { saveUpload, deleteUploadFile, inspectImage } from '../uploads.js';
import { clientIp, nowIso, userAgent } from '../utils.js';
import { validate } from '../validation.js';

export const appealsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.uploads.maxBytes, files: 1, fields: 5 },
});

const appealSchema = z.object({
  studentId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{4,20}$/, '学号格式不正确'),
  realName: z.string().trim().min(1, '请填写姓名').max(40, '姓名过长'),
  note: z.string().trim().max(500, '补充说明最多 500 字').optional().default(''),
});

appealsRouter.post(
  '/',
  rateLimit({
    windowMs: config.rateLimits.appealWindowMs,
    max: config.rateLimits.appealMax,
    message: '申诉提交过于频繁，请稍后再试。',
  }),
  upload.single('card'),
  async (req, res) => {
    const data = validate(appealSchema, req.body);
    if (!req.file) {
      throw new ApiError(400, 'CARD_REQUIRED', '请上传校园卡正面照片。');
    }
    // Validate the attachment before any decision depending on student or account state.
    if (!inspectImage(req.file.buffer)) {
      throw new ApiError(415, 'UNSUPPORTED_IMAGE', '仅支持有效的 JPG、PNG 或 WebP 静态图片。');
    }
    const db = getDb();
    const accepted = () => res.status(202).json({ ok: true, message: '申诉请求已收到，符合条件的申请将交由管理员核实。' });
    const claim = db.prepare(`SELECT u.id FROM users u JOIN students s ON s.student_id = u.student_id
      WHERE s.student_id = ? AND s.name = ? AND u.role = 'user'`);
    const registered = claim.get(data.studentId, data.realName);
    const pending = db.prepare("SELECT id FROM appeals WHERE claimed_user_id = ? AND status = 'pending'");
    if (!registered || pending.get(registered.id)) return accepted();

    const saved = await saveUpload({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      ownerId: null,
      purpose: 'appeal',
    });

    try {
      db.exec('BEGIN IMMEDIATE');
      if (claim.get(data.studentId, data.realName)?.id !== registered.id || pending.get(registered.id)) {
        db.exec('ROLLBACK');
        db.prepare('DELETE FROM uploads WHERE id = ?').run(saved.id);
        await deleteUploadFile({ stored_name: saved.storedName });
        return accepted();
      }
      const result = db
        .prepare(
          `INSERT INTO appeals
            (student_id, real_name, note, card_upload_id, claimed_user_id, status, ip, user_agent, created_at)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
        )
        .run(
          data.studentId,
          data.realName,
          data.note || null,
          saved.id,
          registered.id,
          clientIp(req),
          userAgent(req),
          nowIso(),
        );
      const appealId = Number(result.lastInsertRowid);
      audit(
        req,
        'appeal.submit',
        'appeal',
        appealId,
        { studentId: data.studentId, realName: data.realName },
        {
          id: null,
          nickname: '未登录申诉',
          realName: data.realName,
          studentId: data.studentId,
        },
      );
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      db.prepare('DELETE FROM uploads WHERE id = ?').run(saved.id);
      await deleteUploadFile({ stored_name: saved.storedName });
      throw error;
    }

    return accepted();
  },
);
