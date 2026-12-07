// The vault: the folder of markdown files mirroring every item.
// Layout: <vault>/<Type folder>/<Title>.md, e.g. Tasks/Submit essay.md,
// Journal/2026-12-07.md. Unfiled captures live in Inbox/.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { nfc, safeFileName } from '../core/text.ts';
import type { Item, ItemType } from '../core/types.ts';

export const TYPE_FOLDERS: Record<ItemType, string> = {
  note: 'Notes',
  task: 'Tasks',
  event: 'Events',
  project: 'Projects',
  person: 'People',
  resource: 'Resources',
  journal: 'Journal',
  course: 'Courses',
  period: 'Periods',
};
export const INBOX_FOLDER = 'Inbox';

const FOLDER_TYPES = new Map<string, ItemType>(
  Object.entries(TYPE_FOLDERS).map(([type, folder]) => [folder.toLowerCase(), type as ItemType]),
);

export function folderFor(item: Pick<Item, 'type' | 'inbox'>): string {
  return item.inbox ? INBOX_FOLDER : TYPE_FOLDERS[item.type];
}

export function baseNameFor(item: Pick<Item, 'type' | 'title' | 'start'>): string {
  if (item.type === 'journal' && item.start) return item.start.slice(0, 10);
  return safeFileName(item.title);
}

/** Item type implied by a vault-relative path's top folder (Inbox → note). */
export function typeFromPath(rel: string): ItemType | null {
  const top = rel.split('/')[0].toLowerCase();
  if (top === INBOX_FOLDER.toLowerCase()) return 'note';
  return FOLDER_TYPES.get(top) ?? null;
}

export function isInboxPath(rel: string): boolean {
  return rel.split('/')[0].toLowerCase() === INBOX_FOLDER.toLowerCase();
}

/** Case-insensitive key for a vault-relative path (Windows/macOS ignore case). */
export function pathKey(rel: string): string {
  return nfc(rel).toLowerCase();
}

export function hashContent(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex').slice(0, 32);
}

export function ensureVault(vaultDir: string): void {
  mkdirSync(vaultDir, { recursive: true });
  for (const folder of [...Object.values(TYPE_FOLDERS), INBOX_FOLDER]) {
    mkdirSync(join(vaultDir, folder), { recursive: true });
  }
}

/**
 * Write via a temporary file + rename so a crash never leaves half a file.
 * Falls back to a direct write when another program holds the file (Windows).
 */
export function writeFileAtomic(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  try {
    renameSync(tmp, path);
  } catch {
    rmSync(tmp, { force: true });
    writeFileSync(path, content, 'utf8');
  }
}

/** All .md files under the vault as forward-slash relative paths, skipping dot-folders. */
export function listMarkdownFiles(vaultDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const childRel = rel ? `${rel}/${nfc(entry.name)}` : nfc(entry.name);
      if (entry.isDirectory()) walk(join(dir, entry.name), childRel);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) out.push(childRel);
    }
  };
  walk(vaultDir, '');
  return out.sort();
}
