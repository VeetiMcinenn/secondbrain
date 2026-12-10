// Automatic backups: once a day the server copies the database and the
// markdown vault into backups/secondbrain-<local date and time>/ and keeps the
// newest few (14 by default). Optionally each backup is also copied to a
// second folder, e.g. one that OneDrive syncs, so it survives losing the
// laptop. Like the daily note, it checks every few minutes instead of
// sleeping until a set time, so a laptop that was asleep or off catches up
// soon after it wakes.
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DateTime } from 'luxon';

export const DEFAULT_KEEP = 14;
export const BACKUP_CHECK_MS = 5 * 60_000;
/** After a failed backup, wait this long before trying again. */
export const RETRY_MS = 60 * 60_000;
const NAME = /^secondbrain-(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})-(\d{2})$/;

export interface BackupConfig {
  /** Where backups go (default: backups/ in the app folder). */
  dir: string;
  /** How many to keep; 0 turns automatic backups off. */
  keep: number;
  /** A second folder that gets a copy of every backup, or null. */
  copyDir: string | null;
}

export interface BackupInfo {
  enabled: boolean;
  keep?: number;
  dir?: string;
  /** A second copy goes to another folder. */
  copy?: boolean;
  /** When the newest backup was made (ISO), if any. */
  last?: string | null;
  count?: number;
  /** Why the last automatic backup failed, until one succeeds. */
  error?: string | null;
  problem?: string;
}

export function backupConfigFromEnv(env: NodeJS.ProcessEnv): { config: BackupConfig; problem: string | null } {
  const raw = (env.SECONDBRAIN_BACKUP_KEEP ?? '').trim();
  let keep = DEFAULT_KEEP;
  let problem: string | null = null;
  if (raw !== '') {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 0 && n <= 365) keep = n;
    else problem = `SECONDBRAIN_BACKUP_KEEP must be a whole number from 0 to 365 (got "${raw}"); keeping ${DEFAULT_KEEP}.`;
  }
  const dir = resolve(env.SECONDBRAIN_BACKUP_DIR?.trim() || 'backups');
  const copy = env.SECONDBRAIN_BACKUP_COPY_DIR?.trim();
  return { config: { dir, keep, copyDir: copy ? resolve(copy) : null }, problem };
}

/** `secondbrain-2026-12-08-14-05-09`, in local time so the names match the calendar. */
export function backupName(ms: number, tz: string): string {
  return `secondbrain-${DateTime.fromMillis(ms, { zone: tz }).toFormat('yyyy-MM-dd-HH-mm-ss')}`;
}

export interface BackupEntry {
  name: string;
  path: string;
  /** Local date the backup was made. */
  day: string;
  /** When it was made (ISO with offset). */
  at: string;
}

/** Finished backups in `dir`, oldest first. Other files and folders are ignored. */
export function listBackups(dir: string, tz: string): BackupEntry[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return []; // missing, or not a folder: writing the next backup reports the problem
  }
  const out: BackupEntry[] = [];
  for (const entry of entries) {
    const m = entry.isDirectory() ? NAME.exec(entry.name) : null;
    if (!m || !existsSync(join(dir, entry.name, 'secondbrain.db'))) continue;
    const at = DateTime.fromISO(`${m[1]}T${m[2]}:${m[3]}:${m[4]}`, { zone: tz });
    out.push({ name: entry.name, path: join(dir, entry.name), day: m[1], at: at.toISO() ?? '' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Writes a consistent copy of the database (safe while the app runs) and the
 * vault into `target`. It is written under a temporary name first, so a
 * backup cut short (power loss) never counts as finished.
 */
export function writeBackup(dataDir: string, target: string): void {
  const dbFile = join(dataDir, 'secondbrain.db');
  if (!existsSync(dbFile)) throw new Error(`No database found in ${dataDir}`);
  if (existsSync(target)) throw new Error(`${target} already exists`);
  const partial = `${target}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    db.exec(`VACUUM INTO '${join(partial, 'secondbrain.db').replaceAll("'", "''")}'`);
  } finally {
    db.close();
  }
  const vault = join(dataDir, 'vault');
  if (existsSync(vault)) cpSync(vault, join(partial, 'vault'), { recursive: true });
  renameSync(partial, target);
}

/** Deletes the oldest backups beyond `keep`. Only touches folders named like backups. */
export function pruneBackups(dir: string, keep: number, tz: string): string[] {
  const all = listBackups(dir, tz);
  const old = all.slice(0, Math.max(0, all.length - keep));
  for (const b of old) rmSync(b.path, { recursive: true, force: true });
  return old.map((b) => b.name);
}

/** The full message behind a path-free one, for the server log. */
export function detail(err: unknown): string {
  const cause = (err as Error).cause;
  return cause instanceof Error ? cause.message : (err as Error).message;
}

export interface BackupsOptions {
  dataDir: string;
  tz: string;
  config: BackupConfig | null;
  problem?: string | null;
  now?: () => number;
  log?: (message: string) => void;
}

export class Backups {
  private readonly dataDir: string;
  private readonly tz: string;
  private readonly config: BackupConfig | null;
  private readonly problem: string | null;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private error: string | null = null;
  private failedAt = 0;

  constructor(options: BackupsOptions) {
    this.dataDir = options.dataDir;
    this.tz = options.tz;
    this.config = options.config;
    this.problem = options.problem ?? null;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((m) => console.log(m));
  }

  get enabled(): boolean {
    return this.config !== null && this.config.keep > 0;
  }

  info(): BackupInfo {
    const config = this.config;
    if (!config || config.keep === 0) return { enabled: false, ...(this.problem ? { problem: this.problem } : {}) };
    const all = listBackups(config.dir, this.tz);
    return {
      enabled: true,
      keep: config.keep,
      dir: config.dir,
      copy: config.copyDir !== null,
      last: all.at(-1)?.at ?? null,
      count: all.length,
      error: this.error,
      ...(this.problem ? { problem: this.problem } : {}),
    };
  }

  /**
   * Makes a backup now (also when one was made today), then removes old ones.
   * Error messages leave out the folders' full paths (they reach the browser
   * and the phone); the original error is the `cause`, for the server log.
   */
  runNow(): BackupEntry {
    const config = this.config;
    if (!config || config.keep === 0) throw new Error('Automatic backups are off');
    try {
      return this.backUp(config);
    } catch (err) {
      throw new Error(this.withoutPaths((err as Error).message, config), { cause: err });
    }
  }

  /** Replaces the data and backup folders (and any other absolute path) in a message. */
  private withoutPaths(message: string, config: BackupConfig): string {
    const roots: [string, string][] = [
      [resolve(this.dataDir), 'the data folder'],
      [config.dir, 'the backup folder'],
      ...(config.copyDir ? ([[config.copyDir, 'the second backup folder']] as [string, string][]) : []),
    ];
    let out = message;
    for (const [root, label] of roots.sort((a, b) => b[0].length - a[0].length)) {
      for (const form of new Set([root, root.replaceAll('\\', '/')])) out = out.split(form).join(label);
    }
    return out.replace(/(?:[A-Za-z]:)?[\\/](?:[^\\/'"\s]+[\\/])+[^\\/'"\s]*/g, '…');
  }

  private backUp(config: BackupConfig): BackupEntry {
    mkdirSync(config.dir, { recursive: true });
    // Several clicks in one second: move on to the next free second.
    let name = backupName(this.now(), this.tz);
    for (let s = 1; existsSync(join(config.dir, name)); s++) {
      if (s > 60) throw new Error('Too many backups in one minute; try again in a minute');
      name = backupName(this.now() + s * 1000, this.tz);
    }
    const target = join(config.dir, name);
    writeBackup(this.dataDir, target);
    pruneBackups(config.dir, config.keep, this.tz);
    if (config.copyDir) {
      try {
        mkdirSync(config.copyDir, { recursive: true });
        cpSync(target, join(config.copyDir, name), { recursive: true });
        pruneBackups(config.copyDir, config.keep, this.tz);
      } catch (err) {
        throw new Error(`The backup was saved in ${config.dir}, but copying it to ${config.copyDir} failed: ${(err as Error).message}`);
      }
    }
    this.error = null;
    this.failedAt = 0;
    this.log(`Backup saved: ${target}`);
    return listBackups(config.dir, this.tz).find((b) => b.name === name)!;
  }

  /** The automatic check: one backup per local day. Returns whether it made one. */
  check(): boolean {
    const config = this.config;
    if (!config || config.keep === 0) return false;
    const now = this.now();
    if (this.failedAt && now - this.failedAt < RETRY_MS) return false;
    const today = DateTime.fromMillis(now, { zone: this.tz }).toISODate();
    if (listBackups(config.dir, this.tz).some((b) => b.day === today)) return false;
    if (!existsSync(join(this.dataDir, 'secondbrain.db'))) return false;
    try {
      this.runNow();
      return true;
    } catch (err) {
      this.error = (err as Error).message;
      this.failedAt = now;
      this.log(`Automatic backup failed (next try in an hour): ${detail(err)}`);
      return false;
    }
  }

  start(everyMs = BACKUP_CHECK_MS): void {
    if (!this.enabled || this.timer) return;
    this.check();
    this.timer = setInterval(() => this.check(), everyMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
