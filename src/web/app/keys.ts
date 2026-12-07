// Keyboard helpers. Shortcuts never fire while typing in a field, and never on
// AltGr combinations: on a Finnish keyboard AltGr (= Ctrl+Alt on Windows)
// types characters like [ ] { } @ \ that notes need.
import { useEffect, useRef } from 'react';

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function isAltGr(e: KeyboardEvent): boolean {
  return e.getModifierState?.('AltGraph') || (e.ctrlKey && e.altKey);
}

/** A plain key press (no Ctrl/Alt/Meta) outside text fields. */
export function isPlainKey(e: KeyboardEvent): boolean {
  return !e.ctrlKey && !e.altKey && !e.metaKey && !isTypingTarget(e.target) && !e.defaultPrevented;
}

/** Listen to keydown on the window while the component is mounted. */
export function useKeydown(handler: (e: KeyboardEvent) => void, enabled = true): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!enabled) return;
    const listener = (e: KeyboardEvent) => {
      if (isAltGr(e)) return;
      ref.current(e);
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [enabled]);
}

/** Keyboard navigation for a list: J/K or arrows move, returns the selected index. */
export function moveSelection(e: KeyboardEvent, index: number, length: number): number | null {
  if (length === 0) return null;
  if (e.key === 'j' || e.key === 'ArrowDown') return Math.min(length - 1, index + 1);
  if (e.key === 'k' || e.key === 'ArrowUp') return Math.max(0, index - 1);
  if (e.key === 'Home') return 0;
  if (e.key === 'End') return length - 1;
  return null;
}
