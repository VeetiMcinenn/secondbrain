// Hash-based routing: #/inbox, #/item/<id>, #/calendar/week/2026-12-07 …
// Works with static hosting and installed PWAs without server rewrites.
import { useSyncExternalStore } from 'react';

export interface Route {
  /** Path segments, e.g. ['item', '01abc'] */
  parts: string[];
  params: URLSearchParams;
  path: string;
}

function parse(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [pathPart, query = ''] = raw.split('?');
  const path = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
  return { path, parts: path.split('/').filter(Boolean).map(decodeURIComponent), params: new URLSearchParams(query) };
}

let current = parse(location.hash);
const listeners = new Set<() => void>();

// Each history entry remembers how many app pages lie before it, so "back"
// can stay inside the app (a reload keeps the count).
const depthOf = (state: unknown): number | null => {
  const depth = (state as { sbDepth?: unknown } | null)?.sbDepth;
  return typeof depth === 'number' ? depth : null;
};
let depth = depthOf(history.state) ?? 0;
if (depthOf(history.state) === null) history.replaceState({ ...(history.state ?? {}), sbDepth: depth }, '');

window.addEventListener('hashchange', () => {
  const known = depthOf(history.state);
  if (known === null) {
    depth += 1;
    history.replaceState({ ...(history.state ?? {}), sbDepth: depth }, '');
  } else depth = known;
  current = parse(location.hash);
  listeners.forEach((l) => l());
});

/** Go back to the previous app page, or to `fallback` when the app was opened on this one. */
export function goBack(fallback: string): void {
  if (depth > 0) history.back();
  else navigate(fallback, true);
}

export function useRoute(): Route {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export function navigate(path: string, replace = false): void {
  const hash = '#' + path;
  if (replace) {
    history.replaceState({ sbDepth: depth }, '', hash);
    current = parse(hash);
    listeners.forEach((l) => l());
  } else if (location.hash !== hash) {
    location.hash = hash;
  }
}

export const itemPath = (id: string): string => `/item/${encodeURIComponent(id)}`;
