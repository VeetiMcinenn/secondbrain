// `npm run reindex`: rebuild the database from the markdown vault alone.
// The current database is kept as secondbrain.db.before-reindex-<timestamp>.
// Use this if the database is lost or damaged; the vault holds everything.
import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/storage/store.ts';
import { configFromEnv } from '../src/server/main.ts';

const { dataDir, port, tz } = configFromEnv();

try {
  const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) });
  if (res.ok) {
    console.error('Second Brain is running. Stop it before reindexing.');
    process.exit(1);
  }
} catch {
  // not running: good
}

const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
const dbFile = join(dataDir, 'secondbrain.db');
if (existsSync(dbFile)) {
  renameSync(dbFile, `${dbFile}.before-reindex-${stamp}`);
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(dbFile + suffix)) renameSync(dbFile + suffix, `${dbFile}.before-reindex-${stamp}${suffix}`);
  }
  console.log(`Old database kept as ${dbFile}.before-reindex-${stamp}`);
}

const store = new Store({ dataDir, tz, reconcile: false });
const report = store.reconcile();
console.log(`Rebuilt from the vault: ${report.imported} items imported.`);
for (const error of report.errors) console.error(`  ! ${error}`);
store.close();
