// The visual style for this device (localStorage), shared by the Settings
// picker, the palette commands and App, which puts it on <html data-style>.
import { useSyncExternalStore } from 'react';
import { readStyle, type StyleId } from '../lib/styles.ts';

const KEY = 'sb.style.v1';
const listeners = new Set<() => void>();

function read(): StyleId {
  try {
    return readStyle(localStorage.getItem(KEY));
  } catch {
    return 'classic';
  }
}

let current: StyleId = typeof localStorage === 'undefined' ? 'classic' : read();

export function getStyle(): StyleId {
  return current;
}

export function setStyle(style: StyleId): void {
  current = style;
  try {
    if (style === 'classic') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, style);
  } catch {
    // Private mode: the style lasts until reload.
  }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  // Another tab changed it.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      current = read();
      fn();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', onStorage);
  };
}

export function useStyle(): StyleId {
  return useSyncExternalStore(subscribe, getStyle, () => 'classic' as StyleId);
}
