// `npm run backup [target-folder]`: consistent copy of the database plus the
// markdown vault into backups/secondbrain-<local date and time>/ (or the given
// folder). Safe to run while the app is running. The app also makes one by
// itself every day (src/server/backups.ts).
import { join, resolve } from 'node:path';
import { configFromEnv } from '../src/server/main.ts';
import { backupName, writeBackup } from '../src/server/backups.ts';

const { dataDir, tz, backups } = configFromEnv();
const target = resolve(process.argv[2] ?? join(backups?.config.dir ?? 'backups', backupName(Date.now(), tz)));
try {
  writeBackup(dataDir, target);
} catch (err) {
  console.error(`Backup failed: ${(err as Error).message}`);
  process.exit(1);
}
console.log(`Backup written to ${target}`);
console.log('Restore: stop the app, then copy secondbrain.db and vault/ back into your data folder.');
