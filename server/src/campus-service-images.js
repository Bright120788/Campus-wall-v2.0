import { assert } from './errors.js';

export const CAMPUS_LOST_IMAGE_PURPOSE = 'campus_lost';
export const MAX_CAMPUS_LOST_IMAGES = 3;

// The file endpoint must obey the exact same source-card visibility as the board.
export const entryVisibilityJoins = `JOIN users u ON u.id = e.author_id
  LEFT JOIN posts p ON p.id = e.feed_post_id AND p.deleted_at IS NULL AND p.visibility = 'public'`;
export const entryVisible = "e.deleted_at IS NULL AND u.status <> 'banned' AND (e.feed_post_id IS NULL OR p.id IS NOT NULL)";

export function attachCampusLostImages(db, entryId, imageIds) {
  const attach = db.prepare(`INSERT INTO campus_service_images (entry_id, upload_id, position)
    SELECT e.id, up.id, ? FROM campus_service_entries e JOIN uploads up ON up.owner_id = e.author_id
    WHERE e.id = ? AND e.board = 'lost-found' AND e.loss_kind = 'lost' AND up.id = ? AND up.purpose = ?
      AND NOT EXISTS (SELECT 1 FROM campus_service_images ci WHERE ci.upload_id = up.id)`);
  for (const [position, id] of imageIds.entries()) {
    assert(attach.run(position, entryId, id, CAMPUS_LOST_IMAGE_PURPOSE).changes,
      400, 'INVALID_IMAGES', '寻物图片无效，请重新上传。');
  }
}

export function canReadCampusLostUpload(db, upload) {
  // No owner/admin bypass: unbound images and images from withdrawn/hidden cards aren't served.
  return Boolean(db.prepare(`SELECT 1 FROM campus_service_images ci
    JOIN campus_service_entries e ON e.id = ci.entry_id ${entryVisibilityJoins}
    WHERE ci.upload_id = ? AND e.author_id = ? AND e.board = 'lost-found' AND e.loss_kind = 'lost'
      AND ${entryVisible}`).get(upload.id, upload.owner_id));
}
