// Builds the web app (src/web → dist/web) when sources are newer than the
// last build, so `npm start` always serves the current code (e.g. after git pull).
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SOURCES = ['src/web', 'src/core', 'vite.config.ts', 'package-lock.json'];
const INDEX = 'dist/web/index.html';

function newest(path: string): number {
  if (!existsSync(path)) return 0;
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let max = stat.mtimeMs;
  for (const entry of readdirSync(path)) max = Math.max(max, newest(join(path, entry)));
  return max;
}

export async function ensureWebBuild(force = false): Promise<void> {
  const built = existsSync(INDEX) ? statSync(INDEX).mtimeMs : 0;
  if (!force && built > 0 && built >= Math.max(...SOURCES.map(newest))) return;
  let vite: typeof import('vite');
  try {
    vite = await import('vite');
  } catch {
    if (built > 0) return; // dev tools not installed: serve the existing build
    throw new Error('The web app is not built and Vite is missing. Run `npm install` first.');
  }
  console.log('Building the web app…');
  await vite.build({ configFile: 'vite.config.ts', logLevel: 'warn' });
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/build-web.ts')) {
  await ensureWebBuild(process.argv.includes('--force'));
}
