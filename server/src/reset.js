import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { closeDatabase, prepareDatabase } from './db.js';

if (config.isProduction) {
  throw new Error('拒绝重置生产数据库。');
}

const root = path.parse(config.dataDir).root;
if (path.resolve(config.dataDir) === path.resolve(root)) {
  throw new Error('拒绝重置文件系统根目录。请检查 DATA_DIR。');
}

for (const file of [config.dbPath, `${config.dbPath}-wal`, `${config.dbPath}-shm`]) {
  if (fs.existsSync(file)) fs.rmSync(file, { force: true });
}

if (fs.existsSync(config.uploadDir)) {
  fs.rmSync(config.uploadDir, { recursive: true, force: true });
}

closeDatabase();
await prepareDatabase();
console.log('[db:reset] development database and uploads recreated.');
console.log(`[db:reset] database: ${config.dbPath}`);
