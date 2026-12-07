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
window.addEventListener('hashchange', () => {
  current = parse(location.hash);
  listeners.forEach((l) => l());
});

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
    history.replaceState(null, '', hash);
    current = parse(hash);
    listeners.forEach((l) => l());
  } else if (location.hash !== hash) {
    location.hash = hash;
  }
}

export const itemPath = (id: string): string => `/item/${encodeURIComponent(id)}`;
