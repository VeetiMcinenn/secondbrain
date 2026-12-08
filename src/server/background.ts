// Running Second Brain in the background (Windows): shared helpers for the
// supervisor (scripts/supervisor.ts) and `npm run background`
// (scripts/background.ts). Kept free of side effects so they can be tested.
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';

/** The name under HKCU\...\CurrentVersion\Run (Task Manager → Startup apps shows it). */
export const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
export const RUN_VALUE = 'SecondBrain';
/** Log file size that triggers rotation: the old log is kept once as secondbrain.old.log. */
export const LOG_MAX_BYTES = 1_000_000;
/** A server that ran this long before stopping counts as healthy again. */
export const HEALTHY_MS = 10 * 60_000;

export interface BackgroundPaths {
  pidFile: string;
  logFile: string;
  oldLogFile: string;
}

export function backgroundPaths(dataDir: string): BackgroundPaths {
  return {
    pidFile: join(dataDir, 'background.pid'),
    logFile: join(dataDir, 'logs', 'secondbrain.log'),
    oldLogFile: join(dataDir, 'logs', 'secondbrain.old.log'),
  };
}

export interface PidInfo {
  pid: number;
  startedAt: string;
}

export function readPidFile(file: string): PidInfo | null {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<PidInfo>;
    return typeof data.pid === 'number' && Number.isInteger(data.pid) && data.pid > 0
      ? { pid: data.pid, startedAt: String(data.startedAt ?? '') }
      : null;
  } catch {
    return null;
  }
}

export function writePidFile(file: string, info: PidInfo): void {
  writeFileSync(file, JSON.stringify(info) + '\n');
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The supervisor recorded in the pid file, if it is still running. */
export function runningSupervisor(file: string): PidInfo | null {
  const info = readPidFile(file);
  return info && isAlive(info.pid) ? info : null;
}

/** Whether something accepts connections on 127.0.0.1:port. */
export function portInUse(port: number, timeoutMs = 1000): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ port, host: '127.0.0.1' });
    const finish = (inUse: boolean): void => {
      socket.destroy();
      done(inUse);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/** Wait before restarting after the n-th failure in a row: 2 s, 4 s, 8 s … at most 5 minutes. */
export function restartDelayMs(failures: number): number {
  return Math.min(2 ** Math.max(1, failures) * 1000, 5 * 60_000);
}

/** Moves a log past `maxBytes` aside (one old log is kept). */
export function rotateLog(paths: BackgroundPaths, maxBytes = LOG_MAX_BYTES): boolean {
  if (!existsSync(paths.logFile) || statSync(paths.logFile).size < maxBytes) return false;
  rmSync(paths.oldLogFile, { force: true });
  renameSync(paths.logFile, paths.oldLogFile);
  return true;
}

/** Quotes one argument for a Windows command line. */
function quote(arg: string): string {
  return /[\s"]/.test(arg) ? `"${arg.replaceAll('"', '\\"')}"` : arg;
}

export interface LaunchParts {
  wscript: string;
  launcher: string;
  node: string;
  supervisor: string;
}

/**
 * The command Windows runs at sign-in: wscript starts the supervisor with a
 * hidden window (Node itself always opens a console window).
 */
export function launchCommand(parts: LaunchParts): string {
  return [parts.wscript, '//B', '//Nologo', parts.launcher, parts.node, parts.supervisor].map(quote).join(' ');
}

/** Reads the value back out of `reg query` output, or null when it is not there. */
export function parseRegQuery(output: string, value = RUN_VALUE): string | null {
  for (const line of output.split(/\r?\n/)) {
    const m = /^\s+(\S+)\s+REG_(?:EXPAND_)?SZ\s+(.*)$/.exec(line);
    if (m && m[1].toLowerCase() === value.toLowerCase()) return m[2].trim();
  }
  return null;
}
