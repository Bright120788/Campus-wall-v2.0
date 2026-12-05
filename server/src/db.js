import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { initCampusServices } from './campus-services.js';
import { initMarket } from './market.js';
import { initSocialSchema } from './social.js';
import { migratePostAppeals } from './post-appeal-schema.js';

let database = null;

export function getDb() {
  if (!database) throw new Error('Database has not been initialized');
  return database;
}

function containsPath(parent, child) {
  const relative = path.relative(parent, child);
  return !relative || (!path.isAbsolute(relative) && relative !== '..' &&
    !relative.startsWith(`..${path.sep}`));
}

function checkPublicPaths(privateDirs) {
  const webExists = fs.existsSync(config.webDist);
  const webDist = webExists ? fs.realpathSync(config.webDist) : config.webDist;
  for (const directory of [config.serverRoot, ...privateDirs]) {
    const privateDir = fs.realpathSync(directory);
    if (containsPath(webDist, privateDir) || containsPath(privateDir, webDist)) {
      throw new Error('Production WEB_DIST must not overlap server, database or upload directories.');
    }
  }
  if (webExists) {
    const verifyDirectory = (directory) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) {
          throw new Error('Production WEB_DIST may only contain regular files and directories, not links or special files.');
        }
        const filename = path.join(directory, entry.name);
        if (entry.isDirectory()) verifyDirectory(filename);
        else if (fs.lstatSync(filename).nlink > 1) {
          throw new Error('Production WEB_DIST must not contain hard-linked files.');
        }
      }
    };
    verifyDirectory(webDist);
  }
}

function bootstrapPaths() {
  if (config.isProduction) process.umask(process.umask() | 0o077);
  const directories = new Set([config.dataDir, config.uploadDir, path.dirname(config.dbPath)]);
  for (const directory of directories) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  }
  if (!config.isProduction) return;

  checkPublicPaths(directories);
  for (const directory of directories) {
    const info = fs.lstatSync(directory);
    if (!info.isDirectory() || (process.platform !== 'win32' && (info.mode & 0o077) !== 0)) {
      throw new Error('Production data, upload and database directories must be private (mode 0700 on POSIX; restrictive ACL on Windows), not symlinks.');
    }
  }
  for (const filename of [config.dbPath, `${config.dbPath}-wal`, `${config.dbPath}-shm`, `${config.dbPath}-journal`]) {
    const info = fs.lstatSync(filename, { throwIfNoEntry: false });
    if (info && (!info.isFile() || info.nlink > 1 ||
        (process.platform !== 'win32' && (info.mode & 0o077) !== 0))) {
      throw new Error('Production database and sidecars must be private regular files (mode 0600 on POSIX; restrictive ACL on Windows).');
    }
  }
}

function migrateUploadPurposes(db, schema) {
  const old = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'uploads' AND type = 'table'").get()?.sql;
  if (old?.includes("'campus_lost'")) return;
  const definition = schema.match(/CREATE TABLE IF NOT EXISTS uploads \([\s\S]*?\n\);/)?.[0];
  if (!definition) throw new Error('Missing upload table definition.');
  db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
  try {
    db.exec(definition.replace('IF NOT EXISTS uploads', 'uploads_upgrade'));
    db.exec(`INSERT INTO uploads_upgrade (id, owner_id, purpose, stored_name, original_name, mime, size, created_at)
      SELECT id, owner_id, purpose, stored_name, original_name, mime, size, created_at FROM uploads;
      DROP TABLE uploads;
      ALTER TABLE uploads_upgrade RENAME TO uploads;
      CREATE INDEX idx_upload_owner ON uploads(owner_id, purpose);`);
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Upload migration failed foreign key checks.');
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

function migrate(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('PRAGMA table_info(appeals)').all().some(({ name }) => name === 'claimed_user_id')) {
      // An old appeal is not tied to a specific account and must not be backfilled.
      db.exec('ALTER TABLE appeals ADD COLUMN claimed_user_id INTEGER');
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_appeals_pending_claimed_user
        ON appeals(claimed_user_id) WHERE status = 'pending' AND claimed_user_id IS NOT NULL;
      COMMIT;
    `);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function initDatabase() {
  if (database) return database;
  bootstrapPaths();
  const db = new DatabaseSync(config.dbPath);
  try {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec('PRAGMA busy_timeout = 5000;');
    const schema = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
    db.exec(schema);
    migrateUploadPurposes(db, schema);
    migrate(db);
    initMarket(db);
    initSocialSchema(db);
    migratePostAppeals(db);
    initCampusServices(db);
    database = db;
    return database;
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function prepareDatabase() {
  const db = initDatabase();
  try {
    const { checkProductionDatabase, seedDatabase } = await import('./seed.js');
    const count = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
    await checkProductionDatabase(db, { empty: count === 0 });
    if (count === 0) await seedDatabase(db);
    cleanupExpired();
    return db;
  } catch (error) {
    closeDatabase();
    throw error;
  }
}

export function cleanupExpired() {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  db.prepare('DELETE FROM registration_drafts WHERE expires_at <= ?').run(now);
  db.prepare('DELETE FROM login_codes WHERE expires_at <= ?').run(now);
}

export function closeDatabase() {
  if (!database) return;
  database.close();
  database = null;
}
