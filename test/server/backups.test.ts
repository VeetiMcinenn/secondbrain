import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import { backupConfigFromEnv, backupName, Backups, listBackups, pruneBackups, RETRY_MS, writeBackup } from '../../src/server/backups.ts';
import { openTestStore, tempDir, type TestStore } from '../helpers.ts';

const TZ = 'Europe/Helsinki';
const at = (iso: string): number => Date.parse(iso);

let t: TestStore;
let out: string;
beforeEach(() => {
  t = openTestStore();
  t.store.create({ type: 'note', title: 'Fictional backup note', body: 'Kept safe.' });
  out = tempDir('sb-backups-');
});
afterEach(() => {
  t.cleanup();
  rmSync(out, { recursive: true, force: true });
});

/** A fake finished backup folder. */
function fakeBackup(dir: string, name: string): void {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, 'secondbrain.db'), '');
}

describe('backup settings', () => {
  it('defaults to backups/ and 14 copies, with no second copy', () => {
    const { config, problem } = backupConfigFromEnv({});
    assert.deepEqual(config, { dir: resolve('backups'), keep: 14, copyDir: null });
    assert.equal(problem, null);
  });

  it('reads the folder, the count and the second folder', () => {
    const { config } = backupConfigFromEnv({ SECONDBRAIN_BACKUP_DIR: 'C:/bk', SECONDBRAIN_BACKUP_KEEP: '7', SECONDBRAIN_BACKUP_COPY_DIR: 'D:/OneDrive/bk' });
    assert.deepEqual(config, { dir: resolve('C:/bk'), keep: 7, copyDir: resolve('D:/OneDrive/bk') });
    assert.equal(backupConfigFromEnv({ SECONDBRAIN_BACKUP_KEEP: '0' }).config.keep, 0);
  });

  it('keeps the default and explains a bad count', () => {
    for (const bad of ['-1', 'many', '2.5', '1000']) {
      const { config, problem } = backupConfigFromEnv({ SECONDBRAIN_BACKUP_KEEP: bad });
      assert.equal(config.keep, 14);
      assert.match(problem ?? '', /SECONDBRAIN_BACKUP_KEEP/);
    }
  });
});

describe('backup folders', () => {
  it('names backups by local time', () => {
    assert.equal(backupName(at('2026-12-08T22:30:05Z'), TZ), 'secondbrain-2026-12-09-00-30-05');
  });

  it('writes a database that opens, plus the vault', () => {
    const target = join(out, 'secondbrain-2026-12-08-10-00-00');
    writeBackup(t.dir, target);
    const db = new DatabaseSync(join(target, 'secondbrain.db'), { readOnly: true });
    const row = db.prepare("SELECT count(*) AS n FROM items WHERE title = 'Fictional backup note'").get() as { n: number };
    db.close();
    assert.equal(row.n, 1);
    assert.ok(readdirSync(join(target, 'vault'), { recursive: true }).some((f) => String(f).endsWith('.md')));
    assert.ok(!existsSync(`${target}.partial`));
    assert.throws(() => writeBackup(t.dir, target), /already exists/);
  });

  it('lists only finished backups, oldest first', () => {
    fakeBackup(out, 'secondbrain-2026-12-08-10-00-00');
    fakeBackup(out, 'secondbrain-2026-12-07-10-00-00');
    mkdirSync(join(out, 'secondbrain-2026-12-09-10-00-00.partial')); // cut short
    mkdirSync(join(out, 'secondbrain-2026-12-10-10-00-00')); // no database
    fakeBackup(out, 'holiday photos');
    const list = listBackups(out, TZ);
    assert.deepEqual(list.map((b) => b.name), ['secondbrain-2026-12-07-10-00-00', 'secondbrain-2026-12-08-10-00-00']);
    assert.equal(list[1].day, '2026-12-08');
    assert.equal(list[1].at, '2026-12-08T10:00:00.000+02:00');
    assert.deepEqual(listBackups(join(out, 'missing'), TZ), []);
  });

  it('deletes only the oldest backups beyond the limit, and nothing else', () => {
    for (let d = 1; d <= 5; d++) fakeBackup(out, `secondbrain-2026-12-0${d}-10-00-00`);
    fakeBackup(out, 'my own folder');
    assert.deepEqual(pruneBackups(out, 3, TZ), ['secondbrain-2026-12-01-10-00-00', 'secondbrain-2026-12-02-10-00-00']);
    assert.deepEqual(readdirSync(out).sort(), ['my own folder', 'secondbrain-2026-12-03-10-00-00', 'secondbrain-2026-12-04-10-00-00', 'secondbrain-2026-12-05-10-00-00']);
  });
});

describe('daily backups', () => {
  const make = (now: () => number, more: { keep?: number; copyDir?: string | null } = {}): { backups: Backups; logs: string[] } => {
    const logs: string[] = [];
    const backups = new Backups({
      dataDir: t.dir,
      tz: TZ,
      config: { dir: join(out, 'main'), keep: more.keep ?? 3, copyDir: more.copyDir ?? null },
      now,
      log: (m) => logs.push(m),
    });
    return { backups, logs };
  };

  it('makes one backup per local day and keeps the newest few', () => {
    let now = at('2026-12-08T08:00:00Z');
    const { backups, logs } = make(() => now);
    assert.equal(backups.check(), true);
    now += 5 * 60_000;
    assert.equal(backups.check(), false, 'already backed up today');
    // 23.30 UTC is already the next day in Helsinki.
    now = at('2026-12-08T23:30:00Z');
    assert.equal(backups.check(), true);
    for (const day of ['10', '11', '12']) {
      now = at(`2026-12-${day}T08:00:00Z`);
      assert.equal(backups.check(), true);
    }
    assert.deepEqual(listBackups(join(out, 'main'), TZ).map((b) => b.day), ['2026-12-10', '2026-12-11', '2026-12-12']);
    assert.equal(logs.length, 5);
    assert.match(logs[0], /Backup saved: .*secondbrain-2026-12-08-10-00-00/);
  });

  it('reports the newest backup and the settings', () => {
    const { backups } = make(() => at('2026-12-08T08:00:00Z'));
    assert.equal(backups.info().last, null);
    backups.check();
    assert.deepEqual(backups.info(), { enabled: true, keep: 3, dir: join(out, 'main'), copy: false, last: '2026-12-08T10:00:00.000+02:00', count: 1, error: null });
  });

  it('copies every backup to the second folder and keeps the same number there', () => {
    let now = at('2026-12-01T08:00:00Z');
    const copyDir = join(out, 'OneDrive', 'Second Brain backups');
    const { backups } = make(() => now, { keep: 2, copyDir });
    for (let d = 1; d <= 3; d++) {
      now = at(`2026-12-0${d}T08:00:00Z`);
      backups.check();
    }
    assert.deepEqual(listBackups(copyDir, TZ).map((b) => b.day), ['2026-12-02', '2026-12-03']);
    assert.ok(existsSync(join(copyDir, 'secondbrain-2026-12-03-10-00-00', 'vault')));
    assert.equal(backups.info().copy, true);
  });

  it('"Back up now" works even when today already has one', () => {
    const { backups } = make(() => at('2026-12-08T08:00:00Z'));
    backups.check();
    const b = backups.runNow();
    assert.equal(b.name, 'secondbrain-2026-12-08-10-00-01');
    assert.equal(backups.info().count, 2);
  });

  it('makes a backup for every click, however fast', () => {
    const { backups } = make(() => at('2026-12-08T08:00:00Z'));
    const names = [backups.runNow(), backups.runNow(), backups.runNow()].map((b) => b.name);
    assert.equal(new Set(names).size, 3);
    assert.equal(backups.info().count, 3);
  });

  it('leaves full paths out of error messages', () => {
    const empty = tempDir('sb-nodb-');
    try {
      const backups = new Backups({ dataDir: empty, tz: TZ, config: { dir: join(out, 'main'), keep: 3, copyDir: null }, now: () => at('2026-12-08T08:00:00Z'), log: () => {} });
      assert.throws(
        () => backups.runNow(),
        (err: Error) => !err.message.includes(empty) && !/[A-Za-z]:\\|\/.+\//.test(err.message) && /data folder/.test(err.message),
      );
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it('after a failure, reports it and waits an hour before trying again', () => {
    let now = at('2026-12-08T08:00:00Z');
    const { backups, logs } = make(() => now);
    // A file where the backup folder should be makes every backup fail.
    writeFileSync(join(out, 'main'), 'not a folder');
    assert.equal(backups.check(), false);
    assert.match(backups.info().error ?? '', /\S/);
    assert.match(logs[0], /Automatic backup failed/);
    rmSync(join(out, 'main'));
    now += 10 * 60_000;
    assert.equal(backups.check(), false, 'still waiting');
    now += RETRY_MS;
    assert.equal(backups.check(), true);
    assert.equal(backups.info().error, null);
  });

  it('is off with keep 0 or without settings', () => {
    const { backups } = make(() => at('2026-12-08T08:00:00Z'), { keep: 0 });
    assert.equal(backups.check(), false);
    assert.deepEqual(backups.info(), { enabled: false });
    assert.throws(() => backups.runNow(), /off/);
    assert.deepEqual(new Backups({ dataDir: t.dir, tz: TZ, config: null, problem: 'bad' }).info(), { enabled: false, problem: 'bad' });
    assert.ok(!existsSync(join(out, 'main')));
  });
});

describe('backups over the API', () => {
  it('bootstrap reports them, and "Back up now" makes one', async () => {
    const backups = new Backups({ dataDir: t.dir, tz: TZ, config: { dir: join(out, 'api'), keep: 14, copyDir: null }, log: () => undefined });
    const app = createApp({ store: t.store, port: 4310, backups, background: true });
    const boot = (await (await app.request('http://127.0.0.1:4310/api/bootstrap')).json()) as { system: { background: boolean; backups: { enabled: boolean; last: string | null } } };
    assert.equal(boot.system.background, true);
    assert.equal(boot.system.backups.enabled, true);
    assert.equal(boot.system.backups.last, null);
    const res = await app.request('http://127.0.0.1:4310/api/backups', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 200);
    const info = (await res.json()) as { count: number; last: string };
    assert.equal(info.count, 1);
    assert.match(info.last, /^\d{4}-\d{2}-\d{2}T/);
  });

  it('without backups: off in bootstrap and 409 for "Back up now"', async () => {
    const app = createApp({ store: t.store, port: 4310 });
    const boot = (await (await app.request('http://127.0.0.1:4310/api/bootstrap')).json()) as { system: unknown };
    assert.deepEqual(boot.system, { background: false, backups: { enabled: false } });
    const res = await app.request('http://127.0.0.1:4310/api/backups', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 409);
  });
});
