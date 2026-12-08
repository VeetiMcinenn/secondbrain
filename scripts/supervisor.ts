// The background supervisor: runs `npm start`'s server (scripts/start.ts)
// with no window, writes its output to data/logs/secondbrain.log and starts
// it again if it stops. If something else already serves the port (you
// started `npm start` yourself), it waits and takes over once that stops.
// Started by `npm run background` and, at sign-in, by Windows.
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  backgroundPaths,
  HEALTHY_MS,
  portInUse,
  readPidFile,
  restartDelayMs,
  rotateLog,
  runningSupervisor,
  writePidFile,
} from '../src/server/background.ts';

// Windows starts this in an unknown folder: work from the app folder, where .env and data/ are.
const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
const { configFromEnv } = await import('../src/server/main.ts');
const config = configFromEnv();
const paths = backgroundPaths(config.dataDir);
mkdirSync(dirname(paths.logFile), { recursive: true });

const stamp = (): string => new Date().toLocaleString('sv-SE', { timeZone: config.tz });
const log = (line: string): void => {
  rotateLog(paths);
  appendFileSync(paths.logFile, `${stamp()}  ${line}\n`);
};

const other = runningSupervisor(paths.pidFile);
if (other && other.pid !== process.pid) {
  log(`Already running in the background (process ${other.pid}); this copy exits.`);
  process.exit(0);
}
writePidFile(paths.pidFile, { pid: process.pid, startedAt: new Date().toISOString() });

let child: ChildProcess | null = null;
let stopping = false;
const stop = (): void => {
  stopping = true;
  child?.kill();
  if (readPidFile(paths.pidFile)?.pid === process.pid) rmSync(paths.pidFile, { force: true });
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

log(`Background supervisor started (process ${process.pid}).`);
let failures = 0;
let waitingLogged = false;
while (!stopping) {
  if (await portInUse(config.port)) {
    if (!waitingLogged) log(`Port ${config.port} is in use, probably by npm start in a terminal. Taking over when it stops.`);
    waitingLogged = true;
    await sleep(30_000);
    continue;
  }
  waitingLogged = false;
  const started = Date.now();
  const code = await new Promise<number | null>((done) => {
    child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/start.ts'], {
      cwd: root,
      env: { ...process.env, SECONDBRAIN_BACKGROUND: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    log(`Server started (process ${child.pid}).`);
    for (const stream of [child.stdout, child.stderr]) {
      let rest = '';
      stream?.setEncoding('utf8');
      stream?.on('data', (chunk: string) => {
        const lines = (rest + chunk).split(/\r?\n/);
        rest = lines.pop() ?? '';
        for (const line of lines) if (line.trim()) log(line);
      });
    }
    child.once('exit', (exitCode) => done(exitCode));
    child.once('error', (err) => {
      log(`Could not start the server: ${err.message}`);
      done(null);
    });
  });
  child = null;
  if (stopping) break;
  failures = Date.now() - started > HEALTHY_MS ? 1 : failures + 1;
  const delay = restartDelayMs(failures);
  log(`Server stopped (exit code ${code}). Starting it again in ${delay / 1000} s.`);
  await sleep(delay);
}
