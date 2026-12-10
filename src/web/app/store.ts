// Client-side data store: holds every item and link in memory so views render
// instantly, applies changes optimistically (no spinners) and syncs with the
// server in the background. Live updates from other windows and from files
// edited outside the app arrive over Server-Sent Events.
import { useSyncExternalStore } from 'react';
import { newId } from '../../core/ids.ts';
import { applyPatch, buildItem } from '../../core/items.ts';
import { advanceRecurringTask } from '../../core/recurrence.ts';
import { allTags, extractTitleTags, splitCapture } from '../../core/text.ts';
import { nowIso, today as todayIn } from '../../core/time.ts';
import type { Item, ItemInput, ItemPatch, Link } from '../../core/types.ts';
import { buildTitleIndex, mentionLinks, type TitleIndex } from '../lib/links.ts';
import { api, ApiError, CLIENT_ID } from './api.ts';
import { toast } from './toasts.ts';

/** The AI assistant's status (from the server; never the key). */
export interface AiStatusInfo {
  enabled: boolean;
  provider?: string;
  model?: string;
  host?: string;
  local?: boolean;
  problem?: string;
}

/** Philips Hue's status (from the server; never the key). */
export interface HueStatusInfo {
  enabled: boolean;
  bridge?: string;
  problem?: string;
}

/** Commute planning's status (from the server; never the key). */
export interface CommuteStatusInfo {
  enabled: boolean;
  problem?: string;
}

/** Phone access through Tailscale (from the server; never the passcode hash). */
export interface RemoteStatusInfo {
  enabled: boolean;
  url?: string;
  /** This page came through the phone address. */
  here?: boolean;
  problem?: string;
}

export interface BackupStatusInfo {
  enabled: boolean;
  keep?: number;
  dir?: string;
  copy?: boolean;
  last?: string | null;
  count?: number;
  error?: string | null;
  problem?: string;
}

export interface SystemStatusInfo {
  /** Runs under npm run background (no terminal window, starts with Windows). */
  background: boolean;
  backups: BackupStatusInfo;
}

interface Bootstrap {
  items: Item[];
  links: Link[];
  settings: Record<string, unknown>;
  tz: string;
  today: string;
  version: string;
  ai?: AiStatusInfo;
  hue?: HueStatusInfo;
  commute?: CommuteStatusInfo;
  remote?: RemoteStatusInfo;
  system?: SystemStatusInfo;
}

interface Saved {
  item: Item;
  links: Link[];
}

type ChangeEvent =
  | { kind: 'upsert'; item: Item; links: Link[]; origin: string | null }
  | { kind: 'delete'; id: string; origin: string | null }
  | { kind: 'reload'; origin: string | null };

interface Derived {
  titleIndex: TitleIndex;
  backlinks: Map<string, Link[]>;
  children: Map<string, Item[]>;
  tags: Map<string, number>;
}

/** Strings for messages the store shows; set by the i18n layer. */
export const storeText = {
  deleted: (title: string) => `Deleted “${title}”`,
  undo: 'Undo',
  offline: 'Cannot reach the Second Brain server. Changes will fail until it is running again.',
};

export class ClientStore {
  ready = false;
  offline = false;
  items = new Map<string, Item>();
  linksBySource = new Map<string, Link[]>();
  settings: Record<string, unknown> = {};
  tz = 'Europe/Helsinki';
  serverVersion = '';
  ai: AiStatusInfo = { enabled: false };
  hue: HueStatusInfo = { enabled: false };
  commute: CommuteStatusInfo = { enabled: false };
  remote: RemoteStatusInfo = { enabled: false };
  /** Null with an older server that does not report it. */
  system: SystemStatusInfo | null = null;
  version = 0;

  private listeners = new Set<() => void>();
  private pending = new Map<string, number>();
  private queues = new Map<string, Promise<unknown>>();
  private derivedCache: { version: number; value: Derived } | null = null;
  private source: EventSource | null = null;
  private connectedOnce = false;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  /** After "Back up now". */
  setBackups(backups: BackupStatusInfo): void {
    if (!this.system) return;
    this.system = { ...this.system, backups };
    this.changed();
  }

  private changed(): void {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  // ── Loading and live sync ───────────────────────────────────────────

  async load(): Promise<void> {
    try {
      const boot = await api<Bootstrap>('GET', '/api/bootstrap');
      this.items = new Map(boot.items.map((i) => [i.id, i]));
      this.linksBySource = new Map();
      for (const link of boot.links) this.addToMap(this.linksBySource, link.sourceId, link);
      this.settings = boot.settings;
      this.tz = boot.tz;
      this.serverVersion = boot.version;
      this.ai = boot.ai ?? { enabled: false };
      this.hue = boot.hue ?? { enabled: false };
      this.commute = boot.commute ?? { enabled: false };
      this.remote = boot.remote ?? { enabled: false };
      this.system = boot.system ?? null;
      this.ready = true;
      this.offline = false;
    } catch {
      this.offline = true;
    }
    this.changed();
  }

  connect(): void {
    if (this.source) return;
    this.source = new EventSource('/api/events');
    this.source.addEventListener('hello', () => {
      const wasOffline = this.offline;
      this.offline = false;
      if (this.connectedOnce || wasOffline) void this.load();
      this.connectedOnce = true;
      this.changed();
    });
    this.source.addEventListener('change', (e) => this.onEvent(JSON.parse((e as MessageEvent).data) as ChangeEvent));
    this.source.onerror = () => {
      if (!this.offline) {
        this.offline = true;
        this.changed();
      }
    };
  }

  private onEvent(event: ChangeEvent): void {
    if (event.kind === 'reload') {
      void this.load();
      return;
    }
    if (event.kind === 'delete') {
      if (this.pending.has(event.id) || !this.items.has(event.id)) return;
      this.items.delete(event.id);
      this.linksBySource.delete(event.id);
      this.changed();
      return;
    }
    const { item, links } = event;
    if (this.pending.has(item.id)) return;
    const current = this.items.get(item.id);
    if (current && current.updatedAt > item.updatedAt) return;
    this.items.set(item.id, item);
    this.linksBySource.set(item.id, links);
    this.changed();
  }

  // ── Derived data ────────────────────────────────────────────────────

  private get derived(): Derived {
    if (this.derivedCache?.version === this.version) return this.derivedCache.value;
    const backlinks = new Map<string, Link[]>();
    const children = new Map<string, Item[]>();
    const tags = new Map<string, number>();
    for (const [sourceId, links] of this.linksBySource) {
      if (!this.items.has(sourceId)) continue;
      for (const link of links) if (link.targetId) this.addToMap(backlinks, link.targetId, link);
    }
    for (const item of this.items.values()) {
      if (item.parentId) this.addToMap(children, item.parentId, item);
      for (const tag of allTags(item)) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    }
    const value = { titleIndex: buildTitleIndex(this.items.values()), backlinks, children, tags };
    this.derivedCache = { version: this.version, value };
    return value;
  }

  get titleIndex(): TitleIndex {
    return this.derived.titleIndex;
  }

  get tagCounts(): Map<string, number> {
    return this.derived.tags;
  }

  backlinksOf(id: string): Link[] {
    return this.derived.backlinks.get(id) ?? [];
  }

  childrenOf(id: string): Item[] {
    return this.derived.children.get(id) ?? [];
  }

  linksOf(id: string): Link[] {
    return this.linksBySource.get(id) ?? [];
  }

  get(id: string | null | undefined): Item | undefined {
    return id ? this.items.get(id) : undefined;
  }

  list(filter?: (item: Item) => boolean): Item[] {
    const all = [...this.items.values()];
    return filter ? all.filter(filter) : all;
  }

  today(): string {
    return todayIn(this.tz);
  }

  // ── Mutations (optimistic) ──────────────────────────────────────────

  create(input: ItemInput): Item {
    const id = input.id ?? newId();
    const fields = input.type === 'journal' ? { ...input, start: input.start ?? this.today() } : input;
    let item = buildItem(fields, id, nowIso());
    item = { ...item, parentId: input.parentId ?? null };
    this.setLocal(item, this.localLinks(item, input.parentTitle ?? null));
    void this.track(id, async () => {
      try {
        this.settle(await api<Saved>('POST', '/api/items', { ...fields, id }));
      } catch (err) {
        this.items.delete(id);
        this.linksBySource.delete(id);
        this.changed();
        this.fail(err);
      }
    });
    return item;
  }

  update(id: string, patch: ItemPatch): void {
    const prev = this.items.get(id);
    if (!prev) return;
    let next: Item;
    try {
      next = applyPatch(prev, patch, nowIso());
    } catch (err) {
      this.fail(err);
      return;
    }
    if (patch.parentId !== undefined || patch.parentTitle !== undefined) next = { ...next, parentId: patch.parentId ?? null };
    this.setLocal(next, this.localLinks(next, patch.parentTitle ?? null));
    void this.track(id, async () => {
      try {
        this.settle(await api<Saved>('PATCH', `/api/items/${id}`, patch));
      } catch (err) {
        this.fail(err);
        void this.refresh(id);
      }
    });
  }

  remove(id: string, title = this.items.get(id)?.title ?? ''): void {
    const prev = this.items.get(id);
    if (!prev) return;
    const prevLinks = this.linksBySource.get(id);
    const subtasks = prev.type === 'task' ? this.childrenOf(id).filter((c) => c.type === 'task') : [];
    this.items.delete(id);
    for (const s of subtasks) this.items.delete(s.id);
    this.changed();
    void this.track(id, async () => {
      try {
        await api('DELETE', `/api/items/${id}`);
        // Undo brings the subtasks back too (the server restores them with the parent).
        toast(storeText.deleted(title), { action: { label: storeText.undo, run: () => this.restore(id, [prev, ...subtasks]) } });
      } catch (err) {
        this.setLocal(prev, prevLinks);
        for (const s of subtasks) this.items.set(s.id, s);
        this.fail(err);
      }
    });
  }

  /**
   * Bring an item back from the trash; the server also restores the subtasks
   * deleted with it. `local` shows known copies right away (Undo).
   */
  restore(id: string, local: Item[] = []): void {
    for (const item of local) this.items.set(item.id, item);
    if (local.length) this.changed();
    void this.track(id, async () => {
      try {
        this.settle(await api<Saved>('POST', `/api/items/${id}/restore`));
      } catch (err) {
        this.fail(err);
      }
      void this.load();
    });
  }

  /**
   * Tick a task done (or reopen it). A recurring task moves on to its next
   * occurrence instead and remembers the day it was done ('next').
   */
  toggleDone(id: string): 'done' | 'todo' | 'next' | null {
    const item = this.items.get(id);
    if (!item || item.type !== 'task') return null;
    if (item.status === 'done') {
      this.update(id, { status: 'todo' });
      return 'todo';
    }
    if (item.rrule) {
      const today = this.today();
      let next: ItemPatch | null = null;
      try {
        next = advanceRecurringTask(item, today, this.tz);
      } catch {
        next = null;
      }
      if (next) {
        const before = Array.isArray(item.props.doneDates) ? (item.props.doneDates as string[]) : [];
        const doneDates = [...before.filter((d) => d !== today), today].slice(-50);
        this.update(id, { ...next, status: 'todo', props: { ...item.props, doneDates } });
        return 'next';
      }
    }
    this.update(id, { status: 'done' });
    return 'done';
  }

  /** Quick capture: first line → title, #tags → tags, lands in the inbox. */
  capture(text: string): Item | null {
    const { title, body } = splitCapture(text);
    if (!title) return null;
    const extracted = extractTitleTags(title);
    return this.create({ type: 'note', title: extracted.title || title, body, tags: extracted.tags, inbox: true });
  }

  addLink(sourceId: string, type: string, target: { id?: string; title?: string }): void {
    const targetItem = target.id ? this.items.get(target.id) : undefined;
    const link: Link = { sourceId, type, targetId: target.id ?? null, targetTitle: targetItem?.title ?? target.title ?? '' };
    this.linksBySource.set(sourceId, [...this.linksOf(sourceId), link]);
    this.changed();
    void this.track(sourceId, async () => {
      try {
        await api('POST', '/api/links', { sourceId, type, targetId: target.id, targetTitle: target.title });
      } catch (err) {
        this.fail(err);
      }
      await this.refresh(sourceId);
    });
  }

  removeLink(sourceId: string, link: Link): void {
    this.linksBySource.set(
      sourceId,
      this.linksOf(sourceId).filter((l) => !(l.type === link.type && l.targetId === link.targetId && l.targetTitle === link.targetTitle)),
    );
    this.changed();
    const q = new URLSearchParams({ sourceId, type: link.type });
    if (link.targetId) q.set('targetId', link.targetId);
    else q.set('targetTitle', link.targetTitle);
    void this.track(sourceId, async () => {
      try {
        await api('DELETE', `/api/links?${q}`);
      } catch (err) {
        this.fail(err);
      }
      await this.refresh(sourceId);
    });
  }

  updateSettings(patch: Record<string, unknown>): void {
    this.settings = { ...this.settings, ...patch };
    this.changed();
    api<Record<string, unknown>>('PATCH', '/api/settings', patch).then(
      (s) => {
        this.settings = s;
        this.changed();
      },
      (err) => this.fail(err),
    );
  }

  async refresh(id: string): Promise<void> {
    try {
      const data = await api<Saved>('GET', `/api/items/${id}`);
      if ((this.pending.get(id) ?? 0) > 1) return;
      this.setLocal(data.item, data.links);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        this.items.delete(id);
        this.changed();
      }
    }
  }

  // ── Plumbing ────────────────────────────────────────────────────────

  /** Run requests for one item strictly in order; count them as pending. */
  private track(id: string, run: () => Promise<void>): Promise<void> {
    this.pending.set(id, (this.pending.get(id) ?? 0) + 1);
    const previous = this.queues.get(id) ?? Promise.resolve();
    const next: Promise<void> = previous
      .catch(() => undefined)
      .then(run)
      .finally(() => {
        const left = (this.pending.get(id) ?? 1) - 1;
        if (left <= 0) this.pending.delete(id);
        else this.pending.set(id, left);
        if (this.queues.get(id) === next) this.queues.delete(id);
      });
    this.queues.set(id, next);
    return next;
  }

  /** Accept the server's version unless newer local edits are still queued. */
  private settle(saved: Saved): void {
    if ((this.pending.get(saved.item.id) ?? 0) > 1) return;
    this.setLocal(saved.item, saved.links);
  }

  private setLocal(item: Item, links?: Link[]): void {
    this.items.set(item.id, item);
    if (links) this.linksBySource.set(item.id, links);
    this.changed();
  }

  /** Links as the server will compute them, so backlinks update while typing. */
  private localLinks(item: Item, parentTitle: string | null): Link[] {
    const previous = this.linksOf(item.id);
    const manual = previous.filter((l) => l.type !== 'mention' && l.type !== 'parent');
    const parent: Link[] = item.parentId
      ? [{ sourceId: item.id, type: 'parent', targetId: item.parentId, targetTitle: this.items.get(item.parentId)?.title ?? '' }]
      : parentTitle
        ? [{ sourceId: item.id, type: 'parent', targetId: null, targetTitle: parentTitle }]
        : [];
    return [...mentionLinks(item.id, item.body, this.titleIndex, previous), ...parent, ...manual];
  }

  private addToMap<V>(map: Map<string, V[]>, key: string, value: V): void {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  }

  private fail(err: unknown): void {
    if (err instanceof ApiError && err.status === 0) {
      this.offline = true;
      toast(storeText.offline, { kind: 'error' });
      this.changed();
      return;
    }
    toast(err instanceof Error ? err.message : String(err), { kind: 'error' });
  }
}

export const store = new ClientStore();

/** Subscribe a component to store changes. */
export function useStore(): ClientStore {
  useSyncExternalStore(store.subscribe, store.getVersion);
  return store;
}

export { CLIENT_ID };
