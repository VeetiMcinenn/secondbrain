// `npm run dev`: API server with auto-restart + Vite dev server with hot reload
// on http://localhost:5173 (uses your normal data folder unless
// SECONDBRAIN_DATA_DIR says otherwise; try SECONDBRAIN_DATA_DIR=demo-data).
import { spawn } from 'node:child_process';
import { createServer } from 'vite';

const api = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--watch-path=src', 'src/server/main.ts'], {
  stdio: 'inherit',
  env: { ...process.env, SECONDBRAIN_PORT: '4310' },
});

const vite = await createServer({ configFile: 'vite.config.ts' });
await vite.listen();
vite.printUrls();

const stop = async (): Promise<void> => {
  api.kill();
  await vite.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
