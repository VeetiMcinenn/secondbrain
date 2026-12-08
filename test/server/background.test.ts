import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  backgroundPaths,
  isAlive,
  launchCommand,
  parseRegQuery,
  portInUse,
  readPidFile,
  restartDelayMs,
  rotateLog,
  runningSupervisor,
  writePidFile,
} from '../../src/server/background.ts';
import { tempDir } from '../helpers.ts';

let dir: string;
beforeEach(() => {
  dir = tempDir('sb-background-');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('background helpers', () => {
  it('restarts quickly at first, then backs off to at most 5 minutes', () => {
    assert.deepEqual([1, 2, 3, 4].map(restartDelayMs), [2000, 4000, 8000, 16000]);
    assert.equal(restartDelayMs(0), 2000);
    assert.equal(restartDelayMs(20), 300_000);
  });

  it('builds the hidden start command with quoted paths', () => {
    const cmd = launchCommand({
      wscript: 'C:\\Windows\\System32\\wscript.exe',
      launcher: 'C:\\Users\\Test User\\secondbrain\\scripts\\run-hidden.js',
      node: 'C:\\Program Files\\nodejs\\node.exe',
      supervisor: 'C:\\Users\\Test User\\secondbrain\\scripts\\supervisor.ts',
    });
    assert.equal(
      cmd,
      'C:\\Windows\\System32\\wscript.exe //B //Nologo "C:\\Users\\Test User\\secondbrain\\scripts\\run-hidden.js" "C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\Test User\\secondbrain\\scripts\\supervisor.ts"',
    );
  });

  it('reads the startup entry from reg query output', () => {
    const out = '\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\r\n    SecondBrain    REG_SZ    C:\\Windows\\System32\\wscript.exe //B "x y.js"\r\n\r\n';
    assert.equal(parseRegQuery(out), 'C:\\Windows\\System32\\wscript.exe //B "x y.js"');
    assert.equal(parseRegQuery(out, 'Other'), null);
    assert.equal(parseRegQuery(''), null);
  });

  it('keeps the pid file and tells a running supervisor from a stale one', () => {
    const { pidFile } = backgroundPaths(dir);
    assert.equal(readPidFile(pidFile), null);
    writePidFile(pidFile, { pid: process.pid, startedAt: '2026-12-08T10:00:00.000Z' });
    assert.deepEqual(runningSupervisor(pidFile), { pid: process.pid, startedAt: '2026-12-08T10:00:00.000Z' });
    // A process number that cannot exist: left over from a crash or a restart.
    writePidFile(pidFile, { pid: 2 ** 30, startedAt: '' });
    assert.equal(isAlive(2 ** 30), false);
    assert.equal(runningSupervisor(pidFile), null);
    writeFileSync(pidFile, 'garbage');
    assert.equal(readPidFile(pidFile), null);
  });

  it('rotates a big log once and keeps one old log', () => {
    const paths = backgroundPaths(dir);
    mkdirSync(join(dir, 'logs'));
    writeFileSync(paths.logFile, 'small');
    assert.equal(rotateLog(paths, 100), false);
    writeFileSync(paths.logFile, 'x'.repeat(150));
    assert.equal(rotateLog(paths, 100), true);
    assert.ok(!existsSync(paths.logFile));
    assert.equal(readFileSync(paths.oldLogFile, 'utf8').length, 150);
    assert.equal(rotateLog(paths, 100), false, 'no log yet');
  });

  it('sees whether a port is in use', async () => {
    const server = createServer().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const port = (server.address() as { port: number }).port;
    assert.equal(await portInUse(port), true);
    await new Promise((r) => server.close(r));
    assert.equal(await portInUse(port), false);
  });
});
