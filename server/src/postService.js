import { getDb } from './db.js';
import { ApiError } from './errors.js';
import { postImageIds } from './uploads.js';
import { excerptMarkdown } from './utils.js';

const POST_SELECT = `
  SELECT p.id, p.author_id, p.title, p.body_md, p.visibility, p.moderation_note,
         p.screening_status, p.deleted_at, p.created_at, p.updated_at,
         u.nickname AS author_nickname, u.avatar_seed AS author_avatar_seed, u.avatar_id AS author_avatar_id,
         u.role AS author_role,
         (SELECT COUNT(*) FROM votes v WHERE v.post_id = p.id AND v.value = 1) AS likes,
         (SELECT COUNT(*) FROM votes v WHERE v.post_id = p.id AND v.value = -1) AS downvotes,
         (SELECT COUNT(*) FROM bookmarks b WHERE b.post_id = p.id) AS bookmarks,
         (SELECT COUNT(*) FROM comments c
           WHERE c.post_id = p.id AND c.deleted_at IS NULL AND c.visibility = 'public') AS comments,
         (SELECT COUNT(*) FROM reports r
           WHERE r.target_type = 'post' AND r.target_id = p.id AND r.status = 'pending') AS pending_reports,
         (SELECT v.value FROM votes v WHERE v.post_id = p.id AND v.user_id = ?) AS viewer_vote,
         EXISTS(SELECT 1 FROM bookmarks b WHERE b.post_id = p.id AND b.user_id = ?) AS viewer_bookmarked
    FROM posts p
    LEFT JOIN users u ON u.id = p.author_id
`;

// A single account (including the author) cannot put a post on the hot list.
const HOT_FILTER = `p.visibility = 'public'
  AND p.screening_status NOT IN ('flagged', 'review', 'reject')
  AND (SELECT COUNT(*) FROM (
    SELECT user_id AS participant FROM votes WHERE post_id = p.id AND value = 1
    UNION SELECT user_id FROM bookmarks WHERE post_id = p.id
    UNION SELECT author_id FROM comments WHERE post_id = p.id AND deleted_at IS NULL AND visibility = 'public'
  ) WHERE participant IS NOT NULL AND participant IS NOT p.author_id) >= 2`;

export function heatScore(row) {
  const ageHours = Math.max(0, (Date.now() - new Date(row.created_at).getTime()) / 3_600_000);
  const raw =
    Number(row.likes || 0) * 3 +
    Number(row.comments || 0) * 2 +
    Number(row.bookmarks || 0) * 4 -
    Number(row.downvotes || 0) +
    1;
  return raw / Math.pow(ageHours + 2, 0.65);
}

function tagsFor(postId) {
  return getDb()
    .prepare(
      `SELECT t.name FROM tags t JOIN post_tags pt ON pt.tag_id = t.id
        WHERE pt.post_id = ? ORDER BY t.name COLLATE NOCASE`,
    )
    .all(postId)
    .map((row) => row.name);
}

export function postDto(row, viewer, { full = false } = {}) {
  const isAdmin = viewer?.role === 'admin';
  const isAuthor = Number(row.author_id) === Number(viewer?.id);
  const dto = {
    id: Number(row.id),
    title: row.title,
    excerpt: excerptMarkdown(row.body_md, 200),
    visibility: row.visibility,
    isDeleted: Boolean(row.deleted_at),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    author: row.author_id
      ? {
          id: Number(row.author_id),
          nickname: row.author_nickname,
          avatarSeed: row.author_avatar_seed,
          avatarId: row.author_avatar_id ?? null,
          role: row.author_role,
        }
      : null,
    tags: tagsFor(row.id),
    stats: {
      likes: Number(row.likes || 0),
      downvotes: Number(row.downvotes || 0),
      bookmarks: Number(row.bookmarks || 0),
      comments: Number(row.comments || 0),
    },
    viewer: {
      voted: Number(row.viewer_vote || 0),
      bookmarked: Boolean(row.viewer_bookmarked),
      isAuthor,
    },
  };
  if (full) {
    dto.body = row.body_md;
    dto.imageIds = postImageIds(row.id);
  }
  if (isAdmin) {
    dto.moderationNote = row.moderation_note;
    dto.screeningStatus = row.screening_status;
    dto.pendingReports = Number(row.pending_reports || 0);
  }
  return dto;
}

export function getAccessiblePost(postId, viewer, { allowDeleted = false } = {}) {
  const row = getDb()
    .prepare(`${POST_SELECT} WHERE p.id = ?`)
    .get(Number(viewer?.id) || 0, Number(viewer?.id) || 0, postId);
  if (!row) throw new ApiError(404, 'POST_NOT_FOUND', '帖子不存在或已被删除。');
  if (row.deleted_at && !(allowDeleted && viewer?.role === 'admin')) {
    throw new ApiError(404, 'POST_NOT_FOUND', '帖子不存在或已被删除。');
  }
  if (
    row.visibility === 'private' &&
    Number(row.author_id) !== Number(viewer?.id) &&
    viewer?.role !== 'admin'
  ) {
    throw new ApiError(404, 'POST_NOT_FOUND', '帖子不存在或已被删除。');
  }
  return postDto(row, viewer, { full: true });
}

function buildFilter({ viewer, tag, authorId }) {
  const where = ['p.deleted_at IS NULL', "(p.visibility = 'public' OR p.author_id = ?)"];
  const args = [viewer.id];
  if (authorId) {
    where.push('p.author_id = ?');
    args.push(authorId);
  }
  if (tag) {
    where.push(
      `EXISTS (SELECT 1 FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
                WHERE pt.post_id = p.id AND t.name = ? COLLATE NOCASE)`,
    );
    args.push(tag);
  }
  return { clause: `WHERE ${where.join(' AND ')}`, args };
}

export function listPosts({ viewer, tag = '', page = 1, pageSize = 10, sort = 'latest', authorId = null }) {
  const db = getDb();
  const { clause, args } = buildFilter({ viewer, tag, authorId });
  const viewerId = Number(viewer?.id) || 0;
  const offset = (page - 1) * pageSize;

  if (sort === 'hot') {
    const ranked = db
      .prepare(`${POST_SELECT} ${clause} AND ${HOT_FILTER} ORDER BY p.created_at DESC, p.id DESC LIMIT 500`)
      .all(viewerId, viewerId, ...args)
      .map((row) => ({ row, score: heatScore(row) }))
      .sort((a, b) => b.score - a.score || b.row.id - a.row.id);
    const total = ranked.length;
    const candidates = ranked.slice(offset, offset + pageSize).map(({ row }) => postDto(row, viewer));
    return {
      items: candidates,
      page,
      pageSize,
      total,
      hasMore: offset + candidates.length < total,
      sort,
    };
  }

  const total = db.prepare(`SELECT COUNT(*) AS n FROM posts p ${clause}`).get(...args).n;
  const items = db
    .prepare(`${POST_SELECT} ${clause} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`)
    .all(viewerId, viewerId, ...args, pageSize, offset)
    .map((row) => postDto(row, viewer));
  return {
    items,
    page,
    pageSize,
    total,
    hasMore: offset + items.length < total,
    sort: 'latest',
  };
}

export function ranking(limit = 10) {
  const db = getDb();
  const rows = db
    .prepare(
      `${POST_SELECT}
        WHERE p.deleted_at IS NULL AND ${HOT_FILTER}
        ORDER BY p.created_at DESC, p.id DESC LIMIT 500`,
    )
    .all(0, 0);
  return rows
    .map((row) => ({ row, score: heatScore(row) }))
    .sort((a, b) => b.score - a.score || b.row.id - a.row.id)
    .slice(0, limit)
    .map(({ row, score }, index) => ({
      rank: index + 1,
      score: Math.round(score * 1000) / 1000,
      post: {
        id: Number(row.id),
        title: row.title,
        excerpt: excerptMarkdown(row.body_md, 120),
        createdAt: row.created_at,
        author: row.author_id
          ? { id: Number(row.author_id), nickname: row.author_nickname, avatarSeed: row.author_avatar_seed, avatarId: row.author_avatar_id ?? null }
          : null,
        stats: {
          likes: Number(row.likes || 0),
          comments: Number(row.comments || 0),
          bookmarks: Number(row.bookmarks || 0),
        },
      },
    }));
}

export function topTags(limit = 20) {
  return getDb()
    .prepare(
      `SELECT t.name, COUNT(*) AS count
         FROM tags t
         JOIN post_tags pt ON pt.tag_id = t.id
         JOIN posts p ON p.id = pt.post_id
        WHERE p.deleted_at IS NULL AND p.visibility = 'public'
        GROUP BY t.id, t.name
        ORDER BY count DESC, t.name COLLATE NOCASE
        LIMIT ?`,
    )
    .all(limit);
}
