import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

test('legacy upload migration preserves original post attachment relationships', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'bnds-legacy-'));
  const file = join(directory, 'campus-wall.db');
  process.env.DATA_DIR = directory;
  process.env.DB_PATH = file;
  process.env.NODE_ENV = 'test';
  const { closeDatabase, initDatabase } = await import('../src/db.js');
  try {
    const legacy = new DatabaseSync(file);
    try {
      const schema = await readFile(new URL('../src/schema.sql', import.meta.url), 'utf8');
      legacy.exec(schema.replace("'post', 'report', 'appeal', 'avatar', 'market_product', 'market_evidence', 'campus_lost'", "'post', 'report', 'appeal'"));
      legacy.exec(`INSERT INTO posts (id, title, body_md, created_at, updated_at) VALUES (36, 'legacy', 'old post', '2026-11-01', '2026-11-01');
        INSERT INTO uploads (id, purpose, stored_name, mime, size, created_at) VALUES ('legacy-file', 'post', 'legacy.png', 'image/png', 64, '2026-11-01');
        INSERT INTO post_images (post_id, upload_id) VALUES (36, 'legacy-file');`);
    } finally { legacy.close(); }
    const db = initDatabase();
    assert.equal(db.prepare("SELECT post_id FROM post_images WHERE upload_id = 'legacy-file'").get().post_id, 36);
    assert.equal(db.prepare("SELECT stored_name FROM uploads WHERE id = 'legacy-file'").get().stored_name, 'legacy.png');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    db.exec(`INSERT INTO uploads (id, purpose, stored_name, mime, size, created_at) VALUES
      ('demo-file', 'market_evidence', 'new.jpg', 'image/jpeg', 64, '2026-12-01'),
      ('campus-file', 'campus_lost', 'lost.png', 'image/png', 64, '2026-12-04');`);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'campus_service_images'").get());
    closeDatabase();
    const reopened = initDatabase();
    assert.equal(reopened.prepare('SELECT COUNT(*) AS n FROM uploads').get().n, 3);
    assert.equal(reopened.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally {
    closeDatabase();
    await rm(directory, { recursive: true, force: true });
  }
});
