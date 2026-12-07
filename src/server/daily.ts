// The daily note: each day gets its journal entry automatically, when the
// server starts and soon after every local midnight while it runs. Checking
// every few minutes (rather than sleeping until midnight) also works after
// the computer wakes up from sleep.
import type { Store } from '../storage/store.ts';

export const DAILY_CHECK_MS = 5 * 60_000;

export function keepDailyNotes(store: Pick<Store, 'today' | 'ensureJournal'>, everyMs = DAILY_CHECK_MS): () => void {
  let done = '';
  const check = (): void => {
    const today = store.today();
    if (today === done) return;
    try {
      store.ensureJournal(today);
      done = today;
    } catch (err) {
      console.error(`Could not create the daily note for ${today}:`, err);
    }
  };
  check();
  const timer = setInterval(check, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
