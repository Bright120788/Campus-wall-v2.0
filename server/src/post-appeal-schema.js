export function migratePostAppeals(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS post_appeals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      created_at TEXT NOT NULL,
      handled_at TEXT,
      handled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      resolution_note TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_post_appeals_pending_post
      ON post_appeals(post_id) WHERE status = 'pending';
    CREATE INDEX IF NOT EXISTS idx_post_appeals_status_id ON post_appeals(status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_post_appeals_post_id ON post_appeals(post_id, id DESC);
  `);
}
