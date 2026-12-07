// Shared test helpers: throwaway data folders and a deterministic clock.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type StoreOptions } from '../src/storage/store.ts';

/** A fresh empty folder (set SECONDBRAIN_TEST_TMP to choose where they go). */
export function tempDir(prefix = 'sb-test-'): string {
  const base = process.env.SECONDBRAIN_TEST_TMP ?? tmpdir();
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

/** A clock that starts at `start` and advances one second per call. */
export function tickingClock(start = '2026-12-07T08:00:00.000Z'): () => Date {
  let t = Date.parse(start);
  return () => new Date((t += 1000));
}

export interface TestStore {
  store: Store;
  dir: string;
  reopen: (options?: Partial<StoreOptions>) => Store;
  cleanup: () => void;
}

export function openTestStore(options: Partial<StoreOptions> = {}): TestStore {
  const dir = tempDir();
  const clock = tickingClock();
  const ctx: TestStore = {
    store: new Store({ dataDir: dir, now: clock, ...options }),
    dir,
    reopen: (more = {}) => {
      ctx.store.close();
      ctx.store = new Store({ dataDir: dir, now: clock, ...options, ...more });
      return ctx.store;
    },
    cleanup: () => {
      ctx.store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return ctx;
}
