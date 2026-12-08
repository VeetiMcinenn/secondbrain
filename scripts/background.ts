// `npm run background`: keep Second Brain running in the background, with no
// window, and start it whenever you sign in to Windows.
//   npm run background               turn it on (and start it now)
//   npm run background -- --restart  restart it (after git pull or editing .env)
//   npm run background -- --status   show what is running
//   npm run background -- --off      stop it and stop starting it with Windows
import { spawn, spawnSync } from 'node:child_process';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { rmSync } from 'node:fs';
import { DateTime } from 'luxon';
import {
  backgroundPaths,
  launchCommand,
  parseRegQuery,
  portInUse,
  RUN_KEY,
  RUN_VALUE,
  runningSupervisor,
} from '../src/server/background.ts';
import { backupConfigFromEnv, listBackups } from '../src/server/backups.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
const { configFromEnv } = await import('../src/server/main.ts');
const config = configFromEnv();
const paths = backgroundPaths(config.dataDir);
const url = `http://127.0.0.1:${config.port}`;
const args = process.argv.slice(2);
const mode = args.includes('--off') ? 'off' : args.includes('--status') ? 'status' : args.includes('--restart') ? 'restart' : 'on';
// Only for tests: register under another name so a test never replaces the real entry.
const valueName = process.env.SECONDBRAIN_AUTOSTART_NAME?.trim() || RUN_VALUE;

if (process.platform !== 'win32') {
  console.error('npm run background is for Windows. On macOS or Linux, run npm start from launchd or a systemd user service instead.');
  process.exit(1);
}

const wscript = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wscript.exe');
const launcher = join(root, 'scripts', 'run-hidden.js');
const supervisor = join(root, 'scripts', 'supervisor.ts');
const command = launchCommand({ wscript, launcher, node: process.execPath, supervisor });

function reg(args: string[]): { ok: boolean; out: string } {
  const r = spawnSync('reg', args, { encoding: 'utf8', windowsHide: true });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
const registered = (): string | null => {
  const r = reg(['query', RUN_KEY, '/v', valueName]);
  return r.ok ? parseRegQuery(r.out, valueName) : null;
};

async function startNow(): Promise<boolean> {
  if (runningSupervisor(paths.pidFile)) return true;
  const busy = await portInUse(config.port);
  spawn(wscript, ['//B', '//Nologo', launcher, process.execPath, supervisor], {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
  if (busy) {
    console.log(`Port ${config.port} is already in use, probably by npm start in a terminal window.`);
    console.log('Close that window (or press Ctrl+C in it): the background copy takes over within 30 seconds.');
  }
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    if (runningSupervisor(paths.pidFile) && (busy || (await healthy()))) return true;
  }
  return false;
}

async function healthy(): Promise<boolean> {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function stopNow(): Promise<boolean> {
  const running = runningSupervisor(paths.pidFile);
  if (!running) return false;
  // Stops the supervisor and the server under it. SQLite's journal keeps saved changes safe.
  spawnSync('taskkill', ['/PID', String(running.pid), '/T', '/F'], { windowsHide: true });
  rmSync(paths.pidFile, { force: true });
  for (let i = 0; i < 20 && (await portInUse(config.port)); i++) await sleep(250);
  return true;
}

const inApp = relative(root, paths.logFile);
const logPath = inApp && !inApp.startsWith('..') && !isAbsolute(inApp) ? inApp : paths.logFile;
const when = (iso: string): string => DateTime.fromISO(iso).setZone(config.tz).toFormat('d.M.yyyy H.mm');

if (mode === 'status') {
  const value = registered();
  const running = runningSupervisor(paths.pidFile);
  console.log('Second Brain in the background');
  console.log(`  Starts with Windows: ${value === null ? 'no' : value === command ? 'yes' : 'yes, but from another folder or Node version (run npm run background again)'}`);
  console.log(`  Running in the background: ${running ? `yes, since ${when(running.startedAt)} (process ${running.pid})` : 'no'}`);
  console.log(`  Answers on ${url}: ${(await healthy()) ? 'yes' : 'no'}`);
  const backups = backupConfigFromEnv(process.env).config;
  const last = listBackups(backups.dir, config.tz).at(-1);
  console.log(`  Last backup: ${backups.keep === 0 ? 'automatic backups are off' : last ? `${when(last.at)} in ${backups.dir}` : 'none yet'}`);
  console.log(`  Log: ${logPath}`);
  process.exit(0);
}

if (mode === 'off') {
  const had = registered() !== null;
  if (had && !reg(['delete', RUN_KEY, '/v', valueName, '/f']).ok) {
    console.error('Could not remove the Windows startup entry. Remove "SecondBrain" in Task Manager → Startup apps.');
    process.exit(1);
  }
  const stopped = await stopNow();
  console.log(stopped || had ? 'Second Brain no longer runs in the background or starts with Windows.' : 'Second Brain was not running in the background.');
  console.log('Run it in a terminal with npm start, or turn the background mode on again with npm run background.');
  process.exit(0);
}

// on / restart: build the web app here, so a build error shows in this window.
const { ensureWebBuild } = await import('./build-web.ts');
await ensureWebBuild();
if (mode === 'on') {
  if (!reg(['add', RUN_KEY, '/v', valueName, '/t', 'REG_SZ', '/d', command, '/f']).ok) {
    console.error('Could not add Second Brain to the programs that start with Windows.');
    process.exit(1);
  }
} else if (await stopNow()) {
  console.log('Stopped the background copy.');
}
if (!(await startNow())) {
  console.error(`Second Brain did not start. See the log: ${logPath}`);
  process.exit(1);
}
if (mode === 'restart') {
  console.log(`Second Brain restarted in the background: ${url}`);
} else {
  console.log('Second Brain now runs in the background and starts when you sign in to Windows.');
  console.log(`  Open: ${url} (the installed app works as before)`);
  console.log(`  Log: ${logPath}`);
  console.log('  After git pull or editing .env: npm run background -- --restart');
  console.log('  Check on it: npm run background -- --status');
  console.log('  Turn it off: npm run background -- --off');
}
