// Recently opened items for the command palette. Only ids are kept, in the
// browser's local storage; nothing leaves this machine.
const KEY = 'secondbrain.recent';
const MAX = 20;

export function recentIds(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberVisit(id: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([id, ...recentIds().filter((x) => x !== id)].slice(0, MAX)));
  } catch {
    // Storage full or disabled: recents are a convenience only.
  }
}
