// Small React hooks shared by views.
import { useCallback, useEffect, useRef, useState } from 'react';

/** Debounce a callback; `flush` runs it now if pending. Pending calls flush on unmount. */
export function useDebounced(fn: () => void, delay: number): { schedule: () => void; flush: () => void } {
  const latest = useRef(fn);
  latest.current = fn;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
    latest.current();
  }, []);
  const schedule = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      latest.current();
    }, delay);
  }, [delay]);
  useEffect(() => flush, [flush]);
  return { schedule, flush };
}

/** Re-render every `ms` (for clocks and relative times). */
export function useNow(ms = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
