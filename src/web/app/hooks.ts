// Small React hooks shared by views.
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Debounce a callback; `flush` runs it now if pending. Pending calls flush on
 * unmount and when the page is hidden or left (reload, tab close), where
 * api() sends them with keepalive. beforeunload covers reloads in Chrome;
 * pagehide and visibilitychange cover phones, where beforeunload may not fire.
 */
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
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
    };
  }, [flush]);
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
