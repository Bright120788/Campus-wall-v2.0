import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { getDb } from './db.js';
import { ApiError } from './errors.js';
import { nowIso, randomToken } from './utils.js';
import { canReadMarketUpload } from './market.js';
import { CAMPUS_LOST_IMAGE_PURPOSE, canReadCampusLostUpload } from './campus-service-images.js';

export const IMAGE_TYPES = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg' },
  png: { mime: 'image/png', ext: 'png' },
  webp: { mime: 'image/webp', ext: 'webp' },
};
export const UPLOAD_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;
export const MAX_POST_IMAGES = 8;
export const USER_UPLOAD_PURPOSES = Object.freeze([
  'post', 'report', 'avatar', 'market_product', 'market_evidence', CAMPUS_LOST_IMAGE_PURPOSE,
]);
const MAX_OWNER_BYTES = 256 * 1024 * 1024;

function safeDimensions(width, height) {
  return width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 24_000_000;
}

function validPng(buffer) {
  if (buffer.length < 45 || buffer.readUInt32BE(8) !== 13 || buffer.toString('latin1', 12, 16) !== 'IHDR' ||
      !safeDimensions(buffer.readUInt32BE(16), buffer.readUInt32BE(20))) return false;
  let hasData = false;
  for (let offset = 8; offset + 12 <= buffer.length;) {
    const length = buffer.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > buffer.length) return false;
    const chunk = buffer.toString('latin1', offset + 4, offset + 8);
    if (chunk === 'acTL' || (chunk === 'IHDR' && offset !== 8)) return false;
    if (chunk === 'IDAT' && length > 0) hasData = true;
    if (chunk === 'IEND') return length === 0 && hasData && end === buffer.length;
    offset = end;
  }
  return false;
}

function validJpeg(buffer, avatar = false) {
  if (buffer.readUInt16BE(buffer.length - 2) !== 0xffd9) return false;
  let frame = false;
  for (let offset = 2; offset + 4 < buffer.length;) {
    if (buffer[offset++] !== 0xff) return false;
    while (buffer[offset] === 0xff) offset++;
    if (offset + 3 > buffer.length) return false;
    const marker = buffer[offset++];
    if (marker === 0 || marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) return false;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length - 2) return false;
    // SOF markers carry the decoded dimensions (except the intervening non-SOF codes).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (frame || length < 8 || !safeDimensions(buffer.readUInt16BE(offset + 5), buffer.readUInt16BE(offset + 3))) return false;
      if (avatar && (buffer.readUInt16BE(offset + 5) !== 384 || buffer.readUInt16BE(offset + 3) !== 384)) return false;
      frame = true;
    }
    if (marker === 0xda) return frame && length >= 6 && offset + length < buffer.length - 2;
    offset += length;
  }
  return false;
}

function validWebp(buffer) {
  if (buffer.readUInt32LE(4) !== buffer.length - 8) return false;
  let hasImage = false;
  let offset = 12;
  for (; offset + 8 <= buffer.length;) {
    const chunk = buffer.toString('latin1', offset, offset + 4);
    const length = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + length + (length & 1);
    if (end > buffer.length) return false;
    if (chunk === 'ANIM' || chunk === 'ANMF') return false;
    if (chunk === 'VP8X') {
      if (offset !== 12 || length !== 10 || (buffer[start] & 2) ||
          !safeDimensions(1 + buffer.readUIntLE(start + 4, 3), 1 + buffer.readUIntLE(start + 7, 3))) return false;
    } else if (chunk === 'VP8 ' || chunk === 'VP8L') {
      if (hasImage) return false;
      if (chunk === 'VP8 ') {
        if (length <= 10 || (buffer[start] & 1) || buffer.readUIntBE(start + 3, 3) !== 0x9d012a ||
            !safeDimensions(buffer.readUInt16LE(start + 6) & 0x3fff, buffer.readUInt16LE(start + 8) & 0x3fff)) return false;
      } else {
        if (length <= 5 || buffer[start] !== 0x2f) return false;
        const bits = buffer.readUInt32LE(start + 1);
        if (bits >>> 29 || !safeDimensions(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff))) return false;
      }
      hasImage = true;
    }
    offset = end;
  }
  return hasImage && offset === buffer.length;
}

// Validate container shape and bound dimensions without decoding user data on the server.
export function inspectImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.length > config.uploads.maxBytes) return null;
  if (buffer.readUIntBE(0, 3) === 0xffd8ff && validJpeg(buffer)) return IMAGE_TYPES.jpeg;
  if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && validPng(buffer)) return IMAGE_TYPES.png;
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP' && validWebp(buffer)) return IMAGE_TYPES.webp;
  return null;
}

export async function saveUpload({ buffer, originalName, ownerId = null, purpose }) {
  if (Buffer.isBuffer(buffer) && buffer.length > config.uploads.maxBytes) {
    throw new ApiError(413, 'FILE_TOO_LARGE', `图片不能超过 ${Math.floor(config.uploads.maxBytes / 1024 / 1024)} MB。`);
  }
  const type = inspectImage(buffer);
  if (!type) throw new ApiError(415, 'UNSUPPORTED_IMAGE', '仅支持有效的 JPG、PNG 或 WebP 静态图片。');
  if (purpose === 'avatar' && (type.mime !== 'image/jpeg' || !validJpeg(buffer, true))) {
    throw new ApiError(400, 'AVATAR_CROP_REQUIRED', '请先将头像裁剪为 384×384 的正方形。');
  }
  if (purpose === 'appeal' ? ownerId !== null : !USER_UPLOAD_PURPOSES.includes(purpose) || !Number.isSafeInteger(ownerId) || ownerId <= 0) {
    throw new ApiError(400, 'INVALID_UPLOAD_PURPOSE', '上传用途无效。');
  }

  const id = randomToken(18);
  const storedName = `${id}.${type.ext}`;
  const diskPath = path.join(config.uploadDir, storedName);
  await fs.promises.mkdir(config.uploadDir, { recursive: true, mode: 0o700 });
  // Open separately: after success we own this path even if writing or closing fails.
  const file = await fs.promises.open(diskPath, 'wx', 0o600);
  try {
    try {
      await file.writeFile(buffer);
    } finally {
      await file.close();
    }
    const result = getDb().prepare(
      `INSERT INTO uploads
         (id, owner_id, purpose, stored_name, original_name, mime, size, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?
       WHERE ? IS NULL OR ? + COALESCE((SELECT SUM(size) FROM uploads WHERE owner_id = ?), 0) <= ?`,
    ).run(
      id, ownerId, purpose, storedName, String(originalName || '').slice(0, 180),
      type.mime, buffer.length, nowIso(), ownerId, buffer.length, ownerId, MAX_OWNER_BYTES,
    );
    if (!result.changes) throw new ApiError(413, 'UPLOAD_QUOTA', '当前账号上传空间已满。');
  } catch (error) {
    await deleteUploadFile({ id, stored_name: storedName });
    throw error;
  }
  return { id, mime: type.mime, size: buffer.length, storedName };
}

export function getUpload(id) {
  return getDb().prepare('SELECT * FROM uploads WHERE id = ?').get(id);
}

function safeStoredName(upload) {
  const name = upload?.stored_name;
  if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{24}\.(?:jpg|png|webp)$/.test(name)) return null;
  if (upload.id != null && name.slice(0, 24) !== upload.id) return null;
  return name;
}

export function uploadPath(upload) {
  const name = safeStoredName(upload);
  const type = Object.values(IMAGE_TYPES).find((candidate) => candidate.mime === upload?.mime);
  return name && type && name.endsWith(`.${type.ext}`) ? path.join(config.uploadDir, name) : null;
}

export function postImageIds(postId) {
  return getDb().prepare(
    `SELECT u.id FROM post_images pi JOIN uploads u ON u.id = pi.upload_id
       JOIN posts p ON p.id = pi.post_id
      WHERE p.id = ? AND p.deleted_at IS NULL AND u.purpose = 'post' AND u.owner_id = p.author_id`,
  ).all(postId).map((row) => row.id);
}

export function attachPostImages(db, postId, ownerId, imageIds) {
  const attach = db.prepare(`INSERT INTO post_images (post_id, upload_id)
    SELECT ?, u.id FROM uploads u
      WHERE u.id = ? AND u.owner_id = ? AND u.purpose = 'post'
        AND NOT EXISTS (SELECT 1 FROM post_images pi WHERE pi.upload_id = u.id)`);
  for (const id of imageIds) {
    if (!attach.run(postId, id, ownerId).changes) {
      throw new ApiError(400, 'INVALID_IMAGES', '帖子图片无效，请重新上传。');
    }
  }
}

export function canReadUpload(upload, viewer) {
  if (!upload || !viewer || viewer.status === 'banned') return false;
  if (upload.purpose === CAMPUS_LOST_IMAGE_PURPOSE) return canReadCampusLostUpload(getDb(), upload);
  const isOwner = upload.owner_id != null && Number(upload.owner_id) === viewer.id;
  if (upload.purpose === 'avatar') {
    return isOwner || Boolean(getDb().prepare("SELECT 1 FROM users WHERE id = ? AND avatar_id = ? AND status != 'banned'").get(upload.owner_id, upload.id));
  }
  if (upload.purpose === 'market_product' || upload.purpose === 'market_evidence') {
    return isOwner || canReadMarketUpload(getDb(), upload, viewer);
  }
  if (upload.purpose === 'post') {
    if (isOwner) return true;
    return Boolean(getDb().prepare(
      `SELECT 1 FROM post_images pi JOIN posts p ON p.id = pi.post_id
        WHERE pi.upload_id = ? AND p.author_id = ? AND p.deleted_at IS NULL
          AND (p.visibility = 'public' OR ? = 'admin')`,
    ).get(upload.id, upload.owner_id, viewer.role));
  }
  if (upload.purpose === 'report') {
    if (isOwner) return true;
    return viewer.role === 'admin' && Boolean(getDb().prepare(
      `SELECT 1 FROM report_images ri JOIN reports r ON r.id = ri.report_id
        WHERE ri.upload_id = ? AND r.reporter_id = ? LIMIT 1`,
    ).get(upload.id, upload.owner_id));
  }
  if (upload.purpose === 'appeal') {
    return viewer.role === 'admin' && Boolean(getDb().prepare(
      'SELECT 1 FROM appeals WHERE card_upload_id = ? LIMIT 1',
    ).get(upload.id));
  }
  return false;
}

export async function deleteUploadFile(upload) {
  const name = safeStoredName(upload);
  if (!name) return;
  try {
    await fs.promises.unlink(path.join(config.uploadDir, name));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('[upload] unlink failed:', error.message);
  }
}
