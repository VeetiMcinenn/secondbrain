// The storage layer. SQLite holds the structure (items, typed links, tags,
// search index); every item is mirrored to a readable markdown file in the
// vault. Edits made to those files outside the app (e.g. in Obsidian or a
// text editor) are detected by content hash and imported: the file wins.
//
// All methods are synchronous (node:sqlite + sync fs), which keeps the logic
// simple and free of races for a single-user local app.
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, watch, type FSWatcher } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isId, newId } from '../core/ids.ts';
import { applyPatch, buildItem, sameContent, ValidationError } from '../core/items.ts';
import {
  allTags,
  extractTitleTags,
  linkTargets,
  nfc,
  renameWikiLinks,
  safeFileName,
  splitCapture,
  titleKey,
} from '../core/text.ts';
import { icsToItems, itemsToIcs } from '../core/ical.ts';
import { ftsQuery, hasText, makeFilter, parseSearchQuery, titleBoost, trigramQuery, type SearchContext, type SearchQuery } from '../core/search.ts';
import { DEFAULT_TZ, isDate, nowIso, nowLocal, today } from '../core/time.ts';
import { LINK_TYPE_RE, type Item, type ItemInput, type ItemPatch, type Link } from '../core/types.ts';
import { openDatabase, transaction } from './db.ts';
import { itemToMarkdown, parseMarkdown, type FileLinks, type ParsedFile } from './markdown.ts';
import {
  baseNameFor,
  ensureVault,
  folderFor,
  hashContent,
  isInboxPath,
  listMarkdownFiles,
  pathKey,
  typeFromPath,
  writeFileAtomic,
} from './vault.ts';

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export interface StoreOptions {
  dataDir: string;
  tz?: string;
  now?: () => Date;
  /** Import external edits from the vault when opening (default true). */
  reconcile?: boolean;
}

export type ChangeEvent =
  | { kind: 'upsert'; item: Item; links: Link[]; origin: string | null }
  | { kind: 'delete'; id: string; origin: string | null }
  | { kind: 'reload'; origin: string | null };

export interface ReconcileReport {
  imported: number;
  updated: number;
  recreated: number;
  deleted: number;
  errors: string[];
}

/** If more tracked files than this vanish at once, recreate them instead of deleting items. */
const MAX_AUTO_DELETE = 5;

export const DEFAULT_SETTINGS: Record<string, unknown> = {
  language: 'auto',
  theme: 'system',
  dayStartHour: 7,
  dayEndHour: 22,
  defaultEventMinutes: 60,
  defaultReminderMinutes: 10,
  staleDays: 14,
};

type Row = Record<string, unknown>;

interface Pending {
  dirty: Set<string>;
  deleted: Set<string>;
  fileRemovals: string[];
  imported: Map<string, { rel: string; hash: string }>;
}

interface WriteOptions {
  /** Links from a file's frontmatter (parent/related/custom) to apply. */
  links?: FileLinks;
  /** The change came from this file: record its hash instead of rewriting it. */
  imported?: { rel: string; hash: string };
}

function rowToItem(row: Row): Item {
  return {
    id: row.id as string,
    type: row.type as Item['type'],
    title: row.title as string,
    body: row.body as string,
    status: (row.status as string | null) ?? null,
    priority: Number(row.priority ?? 0),
    due: (row.due as string | null) ?? null,
    start: (row.start as string | null) ?? null,
    end: (row.end as string | null) ?? null,
    rrule: (row.rrule as string | null) ?? null,
    exdates: JSON.parse((row.exdates as string) || '[]'),
    reminders: JSON.parse((row.reminders as string) || '[]'),
    inbox: Number(row.inbox) === 1,
    tags: JSON.parse((row.tags as string) || '[]'),
    props: JSON.parse((row.props as string) || '{}'),
    parentId: (row.parent_id as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    completedAt: (row.completed_at as string | null) ?? null,
    deletedAt: (row.deleted_at as string | null) ?? null,
  };
}

function rowToLink(row: Row): Link {
  return {
    sourceId: row.source_id as string,
    type: row.type as string,
    targetId: (row.target_id as string | null) ?? null,
    targetTitle: row.target_title as string,
  };
}

const ITEM_SELECT = `SELECT i.*, (SELECT l.target_id FROM links l WHERE l.source_id = i.id AND l.type = 'parent') AS parent_id FROM items i`;

/** Title implied by a file: the frontmatter title unless the file was renamed outside the app. */
function titleFromFile(rel: string, fmTitle: string | null): string {
  const file = rel.split('/').at(-1)!.replace(/\.md$/i, '');
  const base = file.replace(/ \(\d+\)$/, '');
  if (fmTitle) {
    // " (2)" may be a duplicate-name counter or part of the real title ("Meeting notes (2)").
    const name = safeFileName(fmTitle).toLowerCase();
    if (name === file.toLowerCase() || name === base.toLowerCase()) return fmTitle;
  }
  return base;
}

export interface SearchHit {
  item: Item;
  score: number;
  /** Body text around the first match; matches are wrapped in \u0001 … \u0002. */
  snippet: string | null;
  /** Found only inside longer words (ranked after whole-word matches). */
  inside: boolean;
}

export interface SearchResults {
  query: SearchQuery;
  total: number;
  hits: SearchHit[];
}

export class Store extends EventEmitter {
  readonly dataDir: string;
  readonly vaultDir: string;
  readonly db: DatabaseSync;
  readonly tz: string;
  private readonly clock: () => Date;
  private pending: Pending | null = null;
  private origin: string | null = null;
  private watcher: FSWatcher | null = null;

  constructor(options: StoreOptions) {
    super();
    this.dataDir = resolve(options.dataDir);
    this.vaultDir = join(this.dataDir, 'vault');
    this.tz = options.tz ?? DEFAULT_TZ;
    this.clock = options.now ?? (() => new Date());
    mkdirSync(this.dataDir, { recursive: true });
    ensureVault(this.vaultDir);
    this.db = openDatabase(join(this.dataDir, 'secondbrain.db'));
    if (options.reconcile !== false) this.reconcile();
  }

  close(): void {
    this.stopWatching();
    if (this.db.isOpen) this.db.close();
  }

  /** Tag change events emitted by fn with an origin (e.g. the browser window that asked). */
  withOrigin<T>(origin: string | null, fn: () => T): T {
    const previous = this.origin;
    this.origin = origin;
    try {
      return fn();
    } finally {
      this.origin = previous;
    }
  }

  private now(): string {
    return nowIso(this.clock());
  }

  today(): string {
    return today(this.tz, this.clock());
  }

  // ── Queries ─────────────────────────────────────────────────────────

  all(): Item[] {
    return this.db.prepare(`${ITEM_SELECT} WHERE i.deleted_at IS NULL ORDER BY i.created_at`).all().map(rowToItem);
  }

  get(id: string): Item | null {
    const row = this.db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(id);
    return row ? rowToItem(row) : null;
  }

  /** Like get(), but throws when missing or deleted. */
  require(id: string): Item {
    const item = this.get(id);
    if (!item || item.deletedAt) throw new NotFoundError(`Item ${id}`);
    return item;
  }

  trash(): Item[] {
    return this.db.prepare(`${ITEM_SELECT} WHERE i.deleted_at IS NOT NULL ORDER BY i.deleted_at DESC`).all().map(rowToItem);
  }

  findByTitle(title: string): Item[] {
    return this.db
      .prepare(`${ITEM_SELECT} WHERE i.title_key = ? AND i.deleted_at IS NULL ORDER BY i.created_at`)
      .all(titleKey(title))
      .map(rowToItem);
  }

  journalFor(date: string): Item | null {
    const row = this.db
      .prepare(`${ITEM_SELECT} WHERE i.type = 'journal' AND i.start = ? AND i.deleted_at IS NULL`)
      .get(date);
    return row ? rowToItem(row) : null;
  }

  /** All links whose source item exists (not deleted). */
  links(): Link[] {
    return this.db
      .prepare(
        `SELECT l.* FROM links l JOIN items s ON s.id = l.source_id WHERE s.deleted_at IS NULL ORDER BY l.source_id, l.type`,
      )
      .all()
      .map(rowToLink);
  }

  linksFrom(id: string): Link[] {
    return this.db.prepare('SELECT * FROM links WHERE source_id = ? ORDER BY type, target_title').all(id).map(rowToLink);
  }

  /** Items linking to this one, with the link type. */
  backlinks(id: string): { type: string; item: Item }[] {
    return this.db
      .prepare(
        `SELECT l.type AS link_type, i.*, (SELECT p.target_id FROM links p WHERE p.source_id = i.id AND p.type = 'parent') AS parent_id
         FROM links l JOIN items i ON i.id = l.source_id
         WHERE l.target_id = ? AND i.deleted_at IS NULL AND i.id != ?
         ORDER BY l.type, i.updated_at DESC`,
      )
      .all(id, id)
      .map((row) => ({ type: row.link_type as string, item: rowToItem(row) }));
  }

  children(id: string): Item[] {
    return this.db
      .prepare(
        `${ITEM_SELECT} WHERE i.deleted_at IS NULL AND i.id IN (SELECT source_id FROM links WHERE type = 'parent' AND target_id = ?) ORDER BY i.created_at`,
      )
      .all(id)
      .map(rowToItem);
  }

  tagCounts(): { tag: string; count: number }[] {
    return this.db
      .prepare(
        `SELECT t.tag, COUNT(*) AS count FROM item_tags t JOIN items i ON i.id = t.item_id
         WHERE i.deleted_at IS NULL GROUP BY t.tag ORDER BY count DESC, t.tag`,
      )
      .all()
      .map((r) => ({ tag: r.tag as string, count: Number(r.count) }));
  }

  /** Vault-relative path of an item's markdown file. */
  filePath(id: string): string | null {
    const row = this.db.prepare('SELECT path FROM item_files WHERE item_id = ?').get(id);
    return row ? (row.path as string) : null;
  }

  // ── Commands ────────────────────────────────────────────────────────

  create(input: ItemInput): Item {
    return this.mutate(() => this.applyCreate(input, {}));
  }

  update(id: string, patch: ItemPatch): Item {
    return this.mutate(() => this.applyUpdate(id, patch, {}));
  }

  /** Move to trash (soft delete). Subtasks of a task go with it. */
  remove(id: string): void {
    this.mutate(() => this.applyRemove(id));
  }

  /** Bring an item back from the trash, with the subtasks that were deleted together with it. */
  restore(id: string): Item {
    return this.mutate(() => {
      const item = this.get(id);
      if (!item) throw new NotFoundError(`Item ${id}`);
      if (!item.deletedAt) return item;
      if (item.type === 'journal' && item.start && this.journalFor(item.start)) {
        throw new ConflictError(`A journal for ${item.start} already exists`);
      }
      this.applyRestore(item);
      return this.require(id);
    });
  }

  /** Delete permanently (only items in the trash). Links pointing here from bodies become ghost links again. */
  purge(id: string): void {
    this.mutate(() => {
      const item = this.get(id);
      if (!item) throw new NotFoundError(`Item ${id}`);
      if (!item.deletedAt) throw new ConflictError(`Item ${id} is not in the trash`);
      const ghostKey = '?' + titleKey(item.title);
      const sources = this.db.prepare('SELECT DISTINCT source_id FROM links WHERE target_id = ?').all(id);
      this.db
        .prepare(`UPDATE OR IGNORE links SET target_id = NULL, target_key = ? WHERE target_id = ? AND type = 'mention'`)
        .run(ghostKey, id);
      this.db.prepare('DELETE FROM links WHERE target_id = ?').run(id);
      const file = this.filePath(id);
      if (file) this.pending!.fileRemovals.push(file);
      this.db.prepare('DELETE FROM items_fts WHERE item_id = ?').run(id);
      this.db.prepare('DELETE FROM items_trigram WHERE item_id = ?').run(id);
      this.db.prepare('DELETE FROM items WHERE id = ?').run(id);
      for (const s of sources) this.markDirty(s.source_id as string);
      this.pending!.deleted.add(id);
    });
  }

  /** Quick capture: first line becomes the title, #tags in it become tags; lands in the inbox. */
  capture(text: string): Item {
    const { title, body } = splitCapture(text);
    if (!title) throw new ValidationError('text', 'nothing to capture');
    const extracted = extractTitleTags(title);
    return this.create({ type: 'note', title: extracted.title || title, body, tags: extracted.tags, inbox: true });
  }

  /** The journal entry for a date, created if missing. */
  ensureJournal(date: string = this.today()): Item {
    if (!isDate(date)) throw new ValidationError('date', 'expected YYYY-MM-DD');
    return this.journalFor(date) ?? this.create({ type: 'journal', start: date });
  }

  /** Add a typed link (related or a custom type). Use update({parentId}) for parents. */
  addLink(sourceId: string, type: string, target: { id?: string | null; title?: string | null }): Link {
    return this.mutate(() => {
      this.require(sourceId);
      if (!LINK_TYPE_RE.test(type) || type === 'mention' || type === 'parent') {
        throw new ValidationError('type', `cannot add a "${type}" link here`);
      }
      const link = this.insertLinkTo(sourceId, type, target);
      this.markDirty(sourceId);
      return link;
    });
  }

  removeLink(sourceId: string, type: string, target: { id?: string | null; title?: string | null }): void {
    this.mutate(() => {
      const key = target.id ? target.id : '?' + titleKey(target.title ?? '');
      this.db.prepare('DELETE FROM links WHERE source_id = ? AND type = ? AND target_key = ?').run(sourceId, type, key);
      this.markDirty(sourceId);
    });
  }

  // ── Settings ────────────────────────────────────────────────────────

  /**
   * Full-text search with filters (syntax: src/core/search.ts). Items where
   * every word matches a whole word or the start of one come first, ranked by
   * BM25 with title matches boosted; then items where a word only appears
   * inside a longer word (Finnish compounds). ä, ö and å are their own
   * letters. Without words, the newest edits come first.
   */
  search(text: string, options: { limit?: number } = {}): SearchResults {
    const query = parseSearchQuery(text, this.today());
    const filter = makeFilter(query, this.searchContext());
    const limit = options.limit ?? 50;
    if (!hasText(query)) {
      const hits = this.all()
        .filter(filter)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
        .map((item): SearchHit => ({ item, score: 0, snippet: null, inside: false }));
      return { query, total: hits.length, hits: hits.slice(0, limit) };
    }
    const seen = new Set<string>();
    const run = (table: string, match: string, snippetSize: number, inside: boolean): SearchHit[] => {
      if (!match) return [];
      const rows = this.db
        .prepare(
          `SELECT item_id, bm25(${table}, 0, 10, 1, 4) AS rank,
                  snippet(${table}, 2, char(1), char(2), '…', ${snippetSize}) AS snip
             FROM ${table} WHERE ${table} MATCH ? ORDER BY rank LIMIT 2000`,
        )
        .all(match);
      const out: SearchHit[] = [];
      for (const row of rows) {
        const id = row.item_id as string;
        if (seen.has(id)) continue;
        const item = this.get(id);
        if (!item || !filter(item)) continue;
        seen.add(id);
        const snippet = String(row.snip ?? '').trim();
        out.push({ item, score: -Number(row.rank) + titleBoost(item.title, query) * 5, snippet: snippet || null, inside });
      }
      return out.sort((a, b) => b.score - a.score);
    };
    const hits = [...run('items_fts', ftsQuery(query), 16, false), ...run('items_trigram', trigramQuery(query), 64, true)];
    return { query, total: hits.length, hits: hits.slice(0, limit) };
  }

  /**
   * Items matching any of the words (as word starts), best first. Retrieval
   * for the assistant: unlike search(), one matching word is enough, and
   * items matching more of them rank higher (BM25, titles weigh most).
   */
  related(words: string[], options: { limit?: number; exclude?: ReadonlySet<string> } = {}): Item[] {
    const limit = options.limit ?? 12;
    const terms = [...new Set(words.map((w) => w.trim().toLowerCase()).filter((w) => /[\p{L}\p{N}]/u.test(w)))];
    if (terms.length === 0) return [];
    const match = terms.map((t) => `"${t.replaceAll('"', '""')}"*`).join(' OR ');
    const rows = this.db
      .prepare('SELECT item_id FROM items_fts WHERE items_fts MATCH ? ORDER BY bm25(items_fts, 0, 10, 1, 4) LIMIT ?')
      .all(match, limit * 3 + (options.exclude?.size ?? 0));
    const out: Item[] = [];
    for (const row of rows) {
      const id = row.item_id as string;
      if (options.exclude?.has(id)) continue;
      const item = this.get(id);
      if (!item || item.deletedAt) continue;
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  }

  private searchContext(): SearchContext {
    return {
      today: this.today(),
      tz: this.tz,
      nowLocal: nowLocal(this.tz, this.clock()),
      idsByTitle: (title) => {
        const exact = this.findByTitle(title);
        if (exact.length) return exact.map((i) => i.id);
        const key = titleKey(title);
        const all = this.all();
        const starts = all.filter((i) => titleKey(i.title).startsWith(key));
        return (starts.length ? starts : all.filter((i) => titleKey(i.title).includes(key))).map((i) => i.id);
      },
      neighbours: (id) => [
        ...this.linksFrom(id).flatMap((l) => (l.targetId ? [l.targetId] : [])),
        ...this.backlinks(id).map((b) => b.item.id),
      ],
      parentOf: (id) => this.get(id)?.parentId ?? null,
    };
  }

  settings(): Record<string, unknown> {
    const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const row of this.db.prepare('SELECT key, value FROM settings').all()) {
      out[row.key as string] = JSON.parse(row.value as string);
    }
    return out;
  }

  updateSettings(patch: Record<string, unknown>): Record<string, unknown> {
    const stmt = this.db.prepare(
      'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    transaction(this.db, () => {
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        if (value === null) this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
        else stmt.run(key, JSON.stringify(value));
      }
    });
    return this.settings();
  }

  // ── Mutation plumbing ───────────────────────────────────────────────

  /** Run DB changes in one transaction; then write files and emit change events. */
  private mutate<T>(fn: () => T, quiet = false): T {
    if (this.pending) return fn();
    this.pending = { dirty: new Set(), deleted: new Set(), fileRemovals: [], imported: new Map() };
    const pending = this.pending;
    try {
      const result = transaction(this.db, fn);
      this.flush(pending, quiet);
      return result;
    } finally {
      this.pending = null;
    }
  }

  private flush(pending: Pending, quiet: boolean): void {
    for (const rel of pending.fileRemovals) rmSync(join(this.vaultDir, rel), { force: true });
    for (const [id, { rel, hash }] of pending.imported) {
      if (pending.deleted.has(id)) continue;
      this.db
        .prepare(
          `INSERT INTO item_files(item_id, path, path_key, hash) VALUES (?, ?, ?, ?)
           ON CONFLICT(item_id) DO UPDATE SET path = excluded.path, path_key = excluded.path_key, hash = excluded.hash`,
        )
        .run(id, rel, pathKey(rel), hash);
    }
    for (const id of pending.dirty) {
      if (pending.deleted.has(id) || pending.imported.has(id)) continue;
      try {
        this.writeItemFile(id);
      } catch (err) {
        console.error(`Could not write the file for item ${id}: ${(err as Error).message}`);
      }
    }
    if (quiet) {
      if (pending.dirty.size || pending.deleted.size || pending.imported.size) {
        this.emit('change', { kind: 'reload', origin: this.origin } satisfies ChangeEvent);
      }
      return;
    }
    for (const id of new Set([...pending.dirty, ...pending.imported.keys()])) {
      if (pending.deleted.has(id)) continue;
      const item = this.get(id);
      if (!item) continue;
      if (item.deletedAt) {
        this.emit('change', { kind: 'delete', id, origin: this.origin } satisfies ChangeEvent);
      } else {
        this.emit('change', { kind: 'upsert', item, links: this.linksFrom(id), origin: this.origin } satisfies ChangeEvent);
      }
    }
    for (const id of pending.deleted) this.emit('change', { kind: 'delete', id, origin: this.origin } satisfies ChangeEvent);
  }

  private markDirty(id: string): void {
    this.pending?.dirty.add(id);
  }

  private applyCreate(rawInput: ItemInput, options: WriteOptions): Item {
    let input = rawInput;
    if (input.id !== undefined && !isId(input.id)) throw new ValidationError('id', 'invalid id');
    const id = input.id ?? newId(this.clock().getTime());
    if (this.get(id)) throw new ConflictError(`Item ${id} already exists`);
    if (input.type === 'journal') {
      input = { ...input, start: input.start ?? this.today() };
      if (!isDate(input.start)) throw new ValidationError('start', 'a journal needs a date');
      if (this.journalFor(input.start!)) throw new ConflictError(`A journal for ${input.start} already exists`);
    }
    const item = buildItem(input, id, this.now());
    this.insertRow(item);
    if (input.parentId) this.setParent(id, { id: input.parentId });
    else if (input.parentTitle) this.setParent(id, { title: input.parentTitle });
    if (options.links) this.applyFileLinks(id, options.links);
    const saved = this.require(id);
    this.syncDerived(saved);
    this.resolveGhosts(saved);
    if (options.imported) this.pending!.imported.set(id, options.imported);
    else this.markDirty(id);
    return this.require(id);
  }

  private applyUpdate(id: string, patch: ItemPatch, options: WriteOptions): Item {
    const existing = this.require(id);
    const next = applyPatch(existing, patch, this.now());
    if (next.type === 'journal') {
      if (!isDate(next.start)) throw new ValidationError('start', 'a journal needs a date');
      const other = this.journalFor(next.start!);
      if (other && other.id !== id) throw new ConflictError(`A journal for ${next.start} already exists`);
    }
    const parentChange = patch.parentId !== undefined || patch.parentTitle !== undefined;
    const contentChanged = !sameContent(existing, next);
    if (!contentChanged && !parentChange && !options.links) {
      if (options.imported) this.pending!.imported.set(id, options.imported);
      return existing;
    }
    this.updateRow(next);
    if (parentChange) {
      if (patch.parentId) this.setParent(id, { id: patch.parentId });
      else if (patch.parentTitle) this.setParent(id, { title: patch.parentTitle });
      else this.setParent(id, {});
    }
    if (options.links) this.applyFileLinks(id, options.links);
    const renamed = next.title !== existing.title;
    if (renamed) this.handleRename(existing, next);
    if (renamed || next.body !== existing.body || next.tags.join() !== existing.tags.join()) {
      this.syncDerived(next);
    }
    if (renamed) this.resolveGhosts(next);
    if (options.imported) this.pending!.imported.set(id, options.imported);
    else this.markDirty(id);
    return this.require(id);
  }

  /** Trash an item; subtasks of a task go with it, stamped with the same time so restore can find them. */
  private applyRemove(id: string, at: string = this.now()): void {
    const item = this.require(id);
    this.db.prepare('UPDATE items SET deleted_at = ? WHERE id = ?').run(at, id);
    this.db.prepare('DELETE FROM items_fts WHERE item_id = ?').run(id);
    this.db.prepare('DELETE FROM items_trigram WHERE item_id = ?').run(id);
    const file = this.filePath(id);
    if (file) {
      this.pending!.fileRemovals.push(file);
      this.db.prepare('DELETE FROM item_files WHERE item_id = ?').run(id);
    }
    this.pending!.deleted.add(id);
    // Items that show this one in their frontmatter or backlinks need refreshing.
    for (const row of this.db.prepare('SELECT DISTINCT source_id FROM links WHERE target_id = ?').all(id)) {
      this.markDirty(row.source_id as string);
    }
    if (item.type === 'task') {
      for (const child of this.children(id)) if (child.type === 'task') this.applyRemove(child.id, at);
    }
  }

  /** Undo applyRemove: the item and the subtasks trashed in the same delete. */
  private applyRestore(item: Item): void {
    const children =
      item.type === 'task' && item.deletedAt
        ? this.db
            .prepare(
              `${ITEM_SELECT} WHERE i.deleted_at = ? AND i.type = 'task' AND i.id IN (SELECT source_id FROM links WHERE type = 'parent' AND target_id = ?)`,
            )
            .all(item.deletedAt, item.id)
            .map(rowToItem)
        : [];
    this.db.prepare('UPDATE items SET deleted_at = NULL WHERE id = ?').run(item.id);
    const restored = this.require(item.id);
    this.syncDerived(restored);
    this.resolveGhosts(restored);
    this.markDirty(item.id);
    for (const child of children) this.applyRestore(child);
  }

  private insertRow(item: Item): void {
    this.db
      .prepare(
        `INSERT INTO items (id, type, title, title_key, body, status, priority, due, start, "end", rrule, exdates,
           reminders, inbox, tags, props, created_at, updated_at, completed_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(...this.rowValues(item));
  }

  private updateRow(item: Item): void {
    const values = this.rowValues(item);
    this.db
      .prepare(
        `UPDATE items SET type = ?, title = ?, title_key = ?, body = ?, status = ?, priority = ?, due = ?, start = ?,
           "end" = ?, rrule = ?, exdates = ?, reminders = ?, inbox = ?, tags = ?, props = ?, created_at = ?,
           updated_at = ?, completed_at = ?
         WHERE id = ?`,
      )
      .run(...values.slice(1), item.id);
  }

  private rowValues(item: Item): (string | number | null)[] {
    return [
      item.id,
      item.type,
      item.title,
      titleKey(item.title),
      item.body,
      item.status,
      item.priority,
      item.due,
      item.start,
      item.end,
      item.rrule,
      JSON.stringify(item.exdates),
      JSON.stringify(item.reminders),
      item.inbox ? 1 : 0,
      JSON.stringify(item.tags),
      JSON.stringify(item.props),
      item.createdAt,
      item.updatedAt,
      item.completedAt,
    ];
  }

  /** Refresh tags, the search index and body [[mention]] links of an item. */
  private syncDerived(item: Item): void {
    const tags = allTags(item);
    this.db.prepare('DELETE FROM item_tags WHERE item_id = ?').run(item.id);
    const insertTag = this.db.prepare('INSERT OR IGNORE INTO item_tags(item_id, tag) VALUES (?, ?)');
    for (const tag of tags) insertTag.run(item.id, tag);
    this.db.prepare('DELETE FROM items_fts WHERE item_id = ?').run(item.id);
    this.db.prepare('DELETE FROM items_trigram WHERE item_id = ?').run(item.id);
    for (const table of ['items_fts', 'items_trigram']) {
      this.db
        .prepare(`INSERT INTO ${table}(item_id, title, body, tags) VALUES (?, ?, ?, ?)`)
        .run(item.id, item.title, item.body, tags.join(' '));
    }
    this.syncMentions(item);
  }

  private syncMentions(item: Item): void {
    const previous = new Set(
      this.db
        .prepare(`SELECT target_id FROM links WHERE source_id = ? AND type = 'mention' AND target_id IS NOT NULL`)
        .all(item.id)
        .map((r) => r.target_id as string),
    );
    this.db.prepare(`DELETE FROM links WHERE source_id = ? AND type = 'mention'`).run(item.id);
    for (const title of linkTargets(item.body)) {
      const targetId = this.resolveTitle(title, previous);
      if (targetId === item.id) continue;
      this.insertLink(item.id, 'mention', targetId, title);
    }
  }

  /** Find the item a [[title]] refers to; prefer ids the source already linked to. */
  private resolveTitle(title: string, prefer: Set<string> = new Set()): string | null {
    const ids = this.db
      .prepare('SELECT id FROM items WHERE title_key = ? AND deleted_at IS NULL ORDER BY created_at')
      .all(titleKey(title))
      .map((r) => r.id as string);
    return ids.find((id) => prefer.has(id)) ?? ids[0] ?? null;
  }

  private insertLink(sourceId: string, type: string, targetId: string | null, targetTitle: string): Link {
    const key = targetId ?? '?' + titleKey(targetTitle);
    this.db
      .prepare('INSERT OR IGNORE INTO links(source_id, type, target_id, target_title, target_key) VALUES (?, ?, ?, ?, ?)')
      .run(sourceId, type, targetId, targetTitle, key);
    return { sourceId, type, targetId, targetTitle };
  }

  private insertLinkTo(sourceId: string, type: string, target: { id?: string | null; title?: string | null }): Link {
    if (target.id) {
      const t = this.require(target.id);
      if (t.id === sourceId) throw new ValidationError('target', 'an item cannot link to itself');
      return this.insertLink(sourceId, type, t.id, t.title);
    }
    const title = (target.title ?? '').trim();
    if (!title) throw new ValidationError('target', 'a link needs a target id or title');
    const id = this.resolveTitle(title);
    if (id === sourceId) throw new ValidationError('target', 'an item cannot link to itself');
    return this.insertLink(sourceId, type, id, id ? this.require(id).title : nfc(title));
  }

  /** Set or clear the parent (belongs-to) link, refusing cycles. */
  private setParent(id: string, parent: { id?: string | null; title?: string | null }): void {
    this.db.prepare(`DELETE FROM links WHERE source_id = ? AND type = 'parent'`).run(id);
    const targetId = parent.id ?? (parent.title ? this.resolveTitle(parent.title) : null);
    if (targetId) {
      let cursor: string | null = targetId;
      const seen = new Set<string>();
      while (cursor && !seen.has(cursor)) {
        if (cursor === id) throw new ValidationError('parent', 'an item cannot be inside itself');
        seen.add(cursor);
        const row: Row | undefined = this.db
          .prepare(`SELECT target_id FROM links WHERE source_id = ? AND type = 'parent'`)
          .get(cursor);
        cursor = row ? ((row.target_id as string | null) ?? null) : null;
      }
      const target = this.require(targetId);
      this.insertLink(id, 'parent', target.id, target.title);
    } else if (parent.title) {
      this.insertLink(id, 'parent', null, nfc(parent.title.trim()));
    }
  }

  /** Replace parent/related/custom links with those written in a file's frontmatter. */
  private applyFileLinks(id: string, links: FileLinks): void {
    const existing = this.linksFrom(id).filter((l) => l.type !== 'mention');
    const preferIds = new Set(existing.map((l) => l.targetId).filter((t): t is string => t !== null));
    const resolve = (title: string): string | null => {
      const linked = existing.find((l) => l.targetId && titleKey(l.targetTitle) === titleKey(title));
      return linked?.targetId ?? this.resolveTitle(title, preferIds);
    };
    this.db.prepare(`DELETE FROM links WHERE source_id = ? AND type != 'mention'`).run(id);
    if (links.parent) {
      const targetId = resolve(links.parent);
      try {
        if (targetId) this.setParent(id, { id: targetId });
        else this.setParent(id, { title: links.parent });
      } catch {
        // A cycle written by hand in a file: drop the parent rather than fail the import.
      }
    }
    const add = (type: string, titles: string[]): void => {
      for (const title of titles) {
        const targetId = resolve(title);
        if (targetId === id) continue;
        this.insertLink(id, type, targetId, title);
      }
    };
    add('related', links.related);
    for (const [type, titles] of Object.entries(links.other)) {
      if (LINK_TYPE_RE.test(type) && type !== 'mention' && type !== 'parent') add(type, titles);
    }
  }

  /** Ghost links waiting for this item's title now point to it. */
  private resolveGhosts(item: Item): void {
    const ghostKey = '?' + titleKey(item.title);
    const sources = this.db.prepare('SELECT DISTINCT source_id FROM links WHERE target_key = ?').all(ghostKey);
    if (sources.length === 0) return;
    this.db.prepare('DELETE FROM links WHERE target_key = ? AND source_id = ?').run(ghostKey, item.id);
    this.db
      .prepare('UPDATE OR IGNORE links SET target_id = ?, target_key = ?, target_title = ? WHERE target_key = ?')
      .run(item.id, item.id, item.title, ghostKey);
    this.db.prepare('DELETE FROM links WHERE target_key = ?').run(ghostKey);
    for (const s of sources) if (s.source_id !== item.id) this.markDirty(s.source_id as string);
  }

  /** After a rename, rewrite [[Old title]] in bodies that link here, keeping links intact. */
  private handleRename(before: Item, after: Item): void {
    const sources = this.db
      .prepare('SELECT DISTINCT source_id, type FROM links WHERE target_id = ?')
      .all(after.id)
      .map((r) => ({ id: r.source_id as string, type: r.type as string }));
    this.db.prepare('UPDATE links SET target_title = ? WHERE target_id = ?').run(after.title, after.id);
    for (const source of sources) {
      if (source.id === after.id) continue;
      this.markDirty(source.id);
      if (source.type !== 'mention') continue;
      const item = this.get(source.id);
      if (!item || item.deletedAt) continue;
      const body = renameWikiLinks(item.body, before.title, after.title);
      if (body === item.body) continue;
      const updated = { ...item, body, updatedAt: this.now() };
      this.updateRow(updated);
      this.syncDerived(updated);
    }
  }

  // ── Files ───────────────────────────────────────────────────────────

  private fileRow(id: string): { path: string; hash: string } | null {
    const row = this.db.prepare('SELECT path, hash FROM item_files WHERE item_id = ?').get(id);
    return row ? { path: row.path as string, hash: row.hash as string } : null;
  }

  private fileLinks(id: string): FileLinks {
    const rows = this.db
      .prepare(
        `SELECT l.type, l.target_title, t.title AS current_title FROM links l LEFT JOIN items t ON t.id = l.target_id
         WHERE l.source_id = ? AND l.type != 'mention' ORDER BY l.type, l.target_title`,
      )
      .all(id);
    const links: FileLinks = { parent: null, related: [], other: {} };
    for (const row of rows) {
      const title = (row.current_title as string | null) ?? (row.target_title as string);
      const type = row.type as string;
      if (type === 'parent') links.parent = title;
      else if (type === 'related') links.related.push(title);
      else (links.other[type] ??= []).push(title);
    }
    return links;
  }

  private pathFree(rel: string, id: string): boolean {
    const row = this.db.prepare('SELECT item_id FROM item_files WHERE path_key = ?').get(pathKey(rel));
    if (row) return row.item_id === id;
    return !existsSync(join(this.vaultDir, rel));
  }

  /** Where an item's file should live; keeps its current path when still appropriate. */
  private allocatePath(item: Item, current: string | null): string {
    const folder = folderFor(item);
    const base = baseNameFor(item);
    if (current) {
      const parts = current.split('/');
      const file = parts.at(-1)!.replace(/\.md$/i, '');
      const fileBase = file.replace(/ \(\d+\)$/, '');
      if (parts[0].toLowerCase() === folder.toLowerCase() && fileBase.toLowerCase() === base.toLowerCase()) {
        if (fileBase === base) return current;
        return [...parts.slice(0, -1), base + file.slice(fileBase.length) + '.md'].join('/');
      }
    }
    for (let n = 1; ; n++) {
      const rel = `${folder}/${n === 1 ? base : `${base} (${n})`}.md`;
      if (this.pathFree(rel, item.id)) return rel;
    }
  }

  private writeItemFile(id: string): void {
    const item = this.get(id);
    if (!item || item.deletedAt) return;
    const current = this.fileRow(id);
    const rel = this.allocatePath(item, current?.path ?? null);
    const content = itemToMarkdown(item, this.fileLinks(id));
    const hash = hashContent(content);
    const abs = join(this.vaultDir, rel);
    if (current && current.path === rel && current.hash === hash && existsSync(abs)) return;
    if (current && current.path !== rel && pathKey(current.path) === pathKey(rel)) {
      try {
        renameSync(join(this.vaultDir, current.path), abs); // case-only rename
      } catch {
        /* the write below still produces the right content */
      }
    }
    writeFileAtomic(abs, content);
    if (current && pathKey(current.path) !== pathKey(rel)) rmSync(join(this.vaultDir, current.path), { force: true });
    this.db
      .prepare(
        `INSERT INTO item_files(item_id, path, path_key, hash) VALUES (?, ?, ?, ?)
         ON CONFLICT(item_id) DO UPDATE SET path = excluded.path, path_key = excluded.path_key, hash = excluded.hash`,
      )
      .run(id, rel, pathKey(rel), hash);
  }

  // ── Sync with the vault (edits made outside the app) ────────────────

  /** Compare every file with the database and import outside edits. */
  reconcile(): ReconcileReport {
    const report: ReconcileReport = { imported: 0, updated: 0, recreated: 0, deleted: 0, errors: [] };
    this.mutate(() => {
      const files = listMarkdownFiles(this.vaultDir);
      const present = new Set(files.map(pathKey));
      for (const rel of files) this.reconcileFile(rel, report);
      const missing = this.db
        .prepare(
          `SELECT f.item_id, f.path, f.path_key FROM item_files f JOIN items i ON i.id = f.item_id WHERE i.deleted_at IS NULL`,
        )
        .all()
        .filter((r) => !present.has(r.path_key as string));
      this.removeMissing(
        missing.map((r) => r.item_id as string),
        report,
      );
      const orphans = this.db
        .prepare('SELECT id FROM items WHERE deleted_at IS NULL AND id NOT IN (SELECT item_id FROM item_files)')
        .all();
      for (const row of orphans) {
        if (this.pending!.dirty.has(row.id as string) || this.pending!.imported.has(row.id as string)) continue;
        this.markDirty(row.id as string);
        report.recreated++;
      }
    }, true);
    return report;
  }

  /**
   * Items whose tracked files vanished: trash them, or, when more than
   * MAX_AUTO_DELETE vanish at once (a folder moved away), write the files
   * again instead.
   */
  private removeMissing(ids: string[], report: ReconcileReport): void {
    const recreate = ids.length > MAX_AUTO_DELETE;
    for (const id of ids) {
      this.db.prepare('DELETE FROM item_files WHERE item_id = ?').run(id);
      const item = this.get(id);
      if (!item || item.deletedAt) continue; // e.g. a subtask already trashed with its parent
      if (recreate) {
        this.markDirty(id);
        report.recreated++;
      } else {
        this.applyRemove(id);
        report.deleted++;
      }
    }
  }

  /**
   * Re-check specific files (used by the file watcher). Files that exist are
   * handled first, so a rename or move is followed before its old path counts
   * as deleted (which would trash a task's subtasks with it).
   */
  reconcilePaths(paths: string[]): ReconcileReport {
    const report: ReconcileReport = { imported: 0, updated: 0, recreated: 0, deleted: 0, errors: [] };
    const unique = [...new Set(paths)];
    const gone: string[] = [];
    for (const rel of unique) {
      if (existsSync(join(this.vaultDir, rel))) this.mutate(() => this.reconcileFile(rel, report));
      else gone.push(rel);
    }
    if (gone.length === 0) return report;
    this.mutate(() => {
      const ids = new Set<string>();
      for (const rel of gone) {
        if (existsSync(join(this.vaultDir, rel))) continue;
        const row = this.db.prepare('SELECT item_id FROM item_files WHERE path_key = ?').get(pathKey(rel));
        if (row) ids.add(row.item_id as string);
      }
      this.removeMissing([...ids], report);
    });
    return report;
  }

  private reconcileFile(rel: string, report: ReconcileReport): void {
    let content: string;
    try {
      content = readFileSync(join(this.vaultDir, rel), 'utf8');
    } catch {
      return;
    }
    const hash = hashContent(content);
    try {
      const tracked = this.db.prepare('SELECT item_id, hash FROM item_files WHERE path_key = ?').get(pathKey(rel));
      if (tracked) {
        if (tracked.hash === hash) return;
        this.importInto(tracked.item_id as string, rel, parseMarkdown(content), hash);
        report.updated++;
        return;
      }
      const parsed = parseMarkdown(content);
      const known = parsed.id && isId(parsed.id) ? this.get(parsed.id) : null;
      if (known) {
        const current = this.fileRow(known.id);
        const stillThere = current && existsSync(join(this.vaultDir, current.path));
        if (!(current && stillThere && pathKey(current.path) !== pathKey(rel))) {
          // The file was moved or renamed outside the app: follow it (and bring back
          // subtasks that were trashed when its old path vanished first).
          if (known.deletedAt) this.applyRestore(known);
          this.db.prepare('DELETE FROM item_files WHERE item_id = ?').run(known.id);
          this.importInto(known.id, rel, parsed, hash);
          report.updated++;
          return;
        }
        parsed.id = null; // a copy of another item's file: import it as a new item
      }
      this.importNew(rel, parsed, hash);
      report.imported++;
    } catch (err) {
      report.errors.push(`${rel}: ${(err as Error).message}`);
    }
  }

  private importInto(id: string, rel: string, parsed: ParsedFile, hash: string): void {
    const existing = this.require(id);
    const imported = { rel, hash };
    const title = titleFromFile(rel, parsed.title);
    if (parsed.error) {
      this.applyUpdate(id, { body: parsed.body }, { imported });
      return;
    }
    const { createdAt: _c, updatedAt: _u, ...fields } = parsed.fields;
    const patch: ItemPatch = {
      ...fields,
      type: fields.type ?? typeFromPath(rel) ?? existing.type,
      title,
      body: parsed.body,
      inbox: fields.inbox ?? isInboxPath(rel),
    };
    try {
      this.applyUpdate(id, patch, { imported, links: parsed.links });
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      // Invalid fields typed by hand: keep the text, ignore the broken metadata.
      this.applyUpdate(id, { title, body: parsed.body }, { imported });
    }
  }

  private importNew(rel: string, parsed: ParsedFile, hash: string): void {
    const imported = { rel, hash };
    const title = titleFromFile(rel, parsed.title);
    const folderType = typeFromPath(rel) ?? 'note';
    this.createFromFile(rel, parsed, title, folderType, { imported });
  }

  /** Create an item from a parsed markdown file (journals for taken dates become notes). */
  private createFromFile(rel: string, parsed: ParsedFile, title: string, folderType: ItemInput['type'] & string, options: WriteOptions): Item {
    const base = rel.split('/').at(-1)!.replace(/\.(md|markdown)$/i, '');
    let input: ItemInput = parsed.error
      ? { type: folderType, title, body: parsed.body, inbox: isInboxPath(rel) }
      : {
          ...parsed.fields,
          id: parsed.id && isId(parsed.id) && !this.get(parsed.id) ? parsed.id : undefined,
          type: parsed.fields.type ?? folderType,
          title,
          body: parsed.body,
          inbox: parsed.fields.inbox ?? isInboxPath(rel),
        };
    if (input.type === 'journal') {
      const date = input.start && isDate(input.start) ? input.start : isDate(base) ? base : null;
      if (!date || this.journalFor(date)) input = { ...input, type: 'note' };
      else input = { ...input, start: date };
    }
    try {
      return this.applyCreate(input, { ...options, links: parsed.error ? undefined : parsed.links });
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      return this.applyCreate({ type: folderType === 'journal' ? 'note' : folderType, title, body: parsed.body }, options);
    }
  }

  /**
   * Import a markdown file from elsewhere (e.g. another Obsidian vault). The
   * frontmatter title wins over the file name; fields this app knows are
   * kept, everything else stays in props. The new file lands in the vault.
   */
  importMarkdownFile(fileName: string, content: string): Item {
    const parsed = parseMarkdown(content);
    const name = nfc(fileName.split(/[\\/]/).at(-1) ?? fileName);
    const title = (parsed.title ?? name.replace(/\.(md|markdown)$/i, '')).trim() || 'Untitled';
    const type = parsed.fields.type ?? 'note';
    return this.mutate(() => this.createFromFile(name, { ...parsed, fields: { ...parsed.fields, inbox: false } }, title, type, {}));
  }

  /**
   * Import events and tasks from iCalendar text. Items keep the calendar's UID
   * (props.icalUid), so importing the same file again updates them instead of
   * making copies.
   */
  importIcs(text: string): { created: number; updated: number; skipped: number; warnings: string[] } {
    const { items, skipped, warnings } = icsToItems(text, this.tz);
    const byUid = new Map<string, Item>();
    for (const item of this.all()) if (typeof item.props.icalUid === 'string') byUid.set(item.props.icalUid, item);
    let created = 0;
    let updated = 0;
    for (const input of items) {
      const uid = typeof input.props?.icalUid === 'string' ? input.props.icalUid : null;
      const existing = uid ? byUid.get(uid) : undefined;
      try {
        if (existing && existing.type === input.type) {
          const { type: _type, props, ...fields } = input;
          this.update(existing.id, { ...fields, props: { ...existing.props, ...props } });
          updated++;
        } else {
          const item = this.create(input);
          if (uid) byUid.set(uid, item);
          created++;
        }
      } catch (err) {
        warnings.push(`${input.title ?? '?'}: ${(err as Error).message}`);
      }
    }
    return { created, updated, skipped, warnings };
  }

  /** Events and dated tasks as an iCalendar file. */
  exportIcs(): string {
    return itemsToIcs(this.all(), this.tz);
  }

  /** Watch the vault and import edits made by other programs while the app runs. */
  startWatching(): void {
    if (this.watcher) return;
    const changed = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      this.watcher = watch(this.vaultDir, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const rel = nfc(filename.toString()).replace(/\\/g, '/');
        if (!rel.toLowerCase().endsWith('.md') || rel.split('/').some((part) => part.startsWith('.'))) return;
        changed.add(rel);
        clearTimeout(timer);
        timer = setTimeout(() => {
          const paths = [...changed];
          changed.clear();
          try {
            const report = this.reconcilePaths(paths);
            for (const e of report.errors) console.error(`Vault sync: ${e}`);
          } catch (err) {
            console.error(`Vault sync failed: ${(err as Error).message}`);
          }
        }, 300);
      });
    } catch (err) {
      console.error(`Cannot watch the vault for outside edits: ${(err as Error).message}`);
    }
  }

  stopWatching(): void {
    this.watcher?.close();
    this.watcher = null;
  }
}
