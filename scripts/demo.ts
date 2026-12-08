// `npm run demo`: start the app on a throwaway copy of fictional sample data
// (./demo-data, port 4311). Your real data folder is never touched.
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Store } from '../src/storage/store.ts';
import { startServer } from '../src/server/main.ts';
import { seedSampleData } from '../sample/seed.ts';
import { ensureWebBuild } from './build-web.ts';

await ensureWebBuild();

const dataDir = resolve('demo-data');
if (existsSync('.env')) process.loadEnvFile('.env'); // e.g. the AI assistant's settings; values already set win
const port = Number(process.env.SECONDBRAIN_DEMO_PORT ?? 4311);
// Phone access is for your real data: the demo has it only when SECONDBRAIN_DEMO_REMOTE_PORT is set.
if (process.env.SECONDBRAIN_DEMO_REMOTE_PORT) process.env.SECONDBRAIN_REMOTE_PORT = process.env.SECONDBRAIN_DEMO_REMOTE_PORT;
else for (const name of ['SECONDBRAIN_REMOTE_URL', 'SECONDBRAIN_REMOTE_PASSCODE_HASH']) delete process.env[name];
const tz = process.env.SECONDBRAIN_TZ ?? 'Europe/Helsinki';

if (existsSync(dataDir)) rmSync(dataDir, { recursive: true, force: true });
const seeding = new Store({ dataDir, tz });
const { items } = seedSampleData(seeding);
// The commute starts from a public square (it needs SECONDBRAIN_DIGITRANSIT_KEY in .env).
seeding.updateSettings({ weatherPlace: { name: 'Helsinki', region: 'Uusimaa', lat: 60.17, lon: 24.94 }, commuteHome: { label: 'Hakaniemen tori, Helsinki', lat: 60.1789, lon: 24.9514 } });
seeding.close();
console.log(`Demo data: ${items} fictional items in ${dataDir}`);

// Daily backups of the fictional data go into demo-data/backups, never into your backups/.
const { close } = startServer({ dataDir, port, tz, backups: { config: { dir: join(dataDir, 'backups'), keep: 14, copyDir: null }, problem: null } });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    close();
    process.exit(0);
  });
}
