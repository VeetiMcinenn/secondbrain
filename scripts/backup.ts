// `npm run backup [target-folder]`: consistent copy of the database plus the
// markdown vault into backups/secondbrain-<timestamp>/ (or the given folder).
// Safe to run while the app is running.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { configFromEnv } from '../src/server/main.ts';

const { dataDir } = configFromEnv();
const dbFile = join(dataDir, 'secondbrain.db');
if (!existsSync(dbFile)) {
  console.error(`No database found in ${dataDir}. Nothing to back up.`);
  process.exit(1);
}

const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
const target = resolve(process.argv[2] ?? join('backups', `secondbrain-${stamp}`));
if (existsSync(join(target, 'secondbrain.db'))) {
  console.error(`${target} already contains a backup.`);
  process.exit(1);
}
mkdirSync(target, { recursive: true });

const db = new DatabaseSync(dbFile, { readOnly: true });
db.exec(`VACUUM INTO '${join(target, 'secondbrain.db').replaceAll("'", "''")}'`);
db.close();
cpSync(join(dataDir, 'vault'), join(target, 'vault'), { recursive: true });

console.log(`Backup written to ${target}`);
console.log('Restore: stop the app, then copy secondbrain.db and vault/ back into your data folder.');
