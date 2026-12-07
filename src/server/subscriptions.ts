// Read-only calendar subscriptions: iCalendar feeds (a university timetable,
// Google Calendar's secret iCal address, …) fetched every half hour and shown
// in the calendar next to your own events. They are not items: nothing is
// written to the vault, and they cannot be edited here (copy one to your own
// calendar to link notes to it). The last copy of each feed is kept in
// <data>/subscriptions/, so the calendar still shows them offline.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { icsToItems } from '../core/ical.ts';
import { newId } from '../core/ids.ts';
import { occurrencesBetween } from '../core/recurrence.ts';
import type { ItemInput } from '../core/types.ts';
import type { Store } from '../storage/store.ts';

export interface Subscription {
  id: string;
  name: string;
  url: string;
  color: string;
  enabled: boolean;
}

export interface SubscriptionStatus {
  ok: boolean;
  error: string | null;
  events: number;
  /** When the feed was last fetched successfully (ISO), or null. */
  fetchedAt: string | null;
}

export interface ExternalOccurrence {
  uid: string;
  calendar: string;
  calendarName: string;
  color: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  description: string | null;
  recurring: boolean;
}

export const REFRESH_MS = 30 * 60_000;
const MAX_BYTES = 20 * 1024 * 1024;

/** webcal:// → https://; only http(s) feeds are allowed. */
export function feedUrl(url: string): string {
  const text = url.trim().replace(/^webcals?:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error('not a valid address');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('the address must start with https://, http:// or webcal://');
  return parsed.toString();
}

/**
 * The address shown in the interface: host and first path segment only.
 * Private feed addresses carry a secret in the path or query, and that
 * secret never goes back to the browser.
 */
export function displayUrl(url: string): string {
  try {
    const u = new URL(feedUrl(url));
    const parts = u.pathname.split('/').filter(Boolean);
    return `${u.host}${parts.length ? `/${parts[0]}` : ''}${parts.length > 1 || u.search ? '/…' : ''}`;
  } catch {
    return '…';
  }
}

export class Subscriptions {
  private events = new Map<string, ItemInput[]>();
  private status = new Map<string, SubscriptionStatus>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly store: Store;
  private readonly dir: string;
  private readonly fetcher: typeof fetch;

  constructor(store: Store, options: { dataDir: string; fetch?: typeof fetch }) {
    this.store = store;
    this.dir = join(options.dataDir, 'subscriptions');
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
  }

  list(): Subscription[] {
    const raw = this.store.settings().subscriptions;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (s): s is Subscription =>
        !!s && typeof s === 'object' && typeof (s as Subscription).id === 'string' && typeof (s as Subscription).url === 'string',
    );
  }

  statusOf(id: string): SubscriptionStatus {
    return this.status.get(id) ?? { ok: false, error: null, events: 0, fetchedAt: null };
  }

  private save(list: Subscription[]): void {
    this.store.updateSettings({ subscriptions: list });
  }

  private cacheFile(id: string): string {
    return join(this.dir, `${id.replace(/[^a-z0-9]/gi, '')}.ics`);
  }

  private ingest(id: string, text: string): number {
    const events = icsToItems(text, this.store.tz).items.filter((i) => i.type === 'event' && i.start);
    this.events.set(id, events);
    return events.length;
  }

  /** Read the cached copies (at start, so the calendar works before the first fetch or offline). */
  loadCache(): void {
    for (const sub of this.list()) {
      const file = this.cacheFile(sub.id);
      if (!existsSync(file)) continue;
      try {
        const count = this.ingest(sub.id, readFileSync(file, 'utf8'));
        this.status.set(sub.id, { ok: true, error: null, events: count, fetchedAt: null });
      } catch {
        // A broken cache is replaced by the next fetch.
      }
    }
  }

  async refresh(id: string): Promise<SubscriptionStatus> {
    const sub = this.list().find((s) => s.id === id);
    if (!sub) throw new Error('no such subscription');
    const previous = this.statusOf(id);
    try {
      const res = await this.fetcher(feedUrl(sub.url), {
        headers: { accept: 'text/calendar, */*;q=0.5', 'user-agent': 'SecondBrain (read-only calendar subscription)' },
        signal: AbortSignal.timeout(20_000),
        redirect: 'follow',
      });
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      const text = await res.text();
      if (text.length > MAX_BYTES) throw new Error('the feed is larger than 20 MB');
      if (!text.includes('BEGIN:VCALENDAR')) throw new Error('this address does not return an iCalendar (.ics) feed');
      const count = this.ingest(id, text);
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(this.cacheFile(id), text);
      const status = { ok: true, error: null, events: count, fetchedAt: new Date().toISOString() };
      this.status.set(id, status);
      return status;
    } catch (err) {
      const message = (err as Error).name === 'TimeoutError' ? 'no answer in 20 seconds' : (err as Error).message;
      const status = { ...previous, ok: false, error: message };
      this.status.set(id, status);
      return status;
    }
  }

  async refreshAll(): Promise<void> {
    await Promise.all(this.list().filter((s) => s.enabled).map((s) => this.refresh(s.id)));
  }

  async add(input: { name?: unknown; url?: unknown; color?: unknown }): Promise<{ subscription: Subscription; status: SubscriptionStatus }> {
    if (typeof input.url !== 'string' || !input.url.trim()) throw new Error('the address is missing');
    const url = feedUrl(input.url);
    const subscription: Subscription = {
      id: newId(),
      name: typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 80) : new URL(url).host,
      url,
      color: typeof input.color === 'string' && input.color ? input.color : 'gray',
      enabled: true,
    };
    this.save([...this.list(), subscription]);
    return { subscription, status: await this.refresh(subscription.id) };
  }

  update(id: string, patch: { name?: unknown; color?: unknown; enabled?: unknown }): Subscription {
    const list = this.list();
    const sub = list.find((s) => s.id === id);
    if (!sub) throw new Error('no such subscription');
    if (typeof patch.name === 'string' && patch.name.trim()) sub.name = patch.name.trim().slice(0, 80);
    if (typeof patch.color === 'string' && patch.color) sub.color = patch.color;
    if (typeof patch.enabled === 'boolean') sub.enabled = patch.enabled;
    this.save(list);
    return sub;
  }

  remove(id: string): void {
    this.save(this.list().filter((s) => s.id !== id));
    this.events.delete(id);
    this.status.delete(id);
    rmSync(this.cacheFile(id), { force: true });
  }

  /** Occurrences of all enabled subscriptions overlapping [from, to] (local dates). */
  occurrences(from: string, to: string): ExternalOccurrence[] {
    const out: ExternalOccurrence[] = [];
    for (const sub of this.list()) {
      if (!sub.enabled) continue;
      for (const event of this.events.get(sub.id) ?? []) {
        const series = { start: event.start!, end: event.end ?? null, rrule: event.rrule ?? null, exdates: event.exdates ?? [] };
        for (const occ of occurrencesBetween(series, from, to, this.store.tz, 500)) {
          const uid = typeof event.props?.icalUid === 'string' ? event.props.icalUid : `${event.title}|${event.start}`;
          out.push({
            uid: `${sub.id}|${uid}|${occ.key}`,
            calendar: sub.id,
            calendarName: sub.name,
            color: sub.color,
            title: event.title ?? '',
            start: occ.start,
            end: occ.end ?? occ.start,
            allDay: occ.start.length <= 10,
            location: typeof event.props?.location === 'string' ? event.props.location : null,
            description: event.body || null,
            recurring: !!event.rrule,
          });
        }
      }
    }
    return out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  }

  /** Load the cached copies, fetch everything now and then every half hour. */
  start(everyMs = REFRESH_MS): void {
    this.loadCache();
    void this.refreshAll();
    this.timer = setInterval(() => void this.refreshAll(), everyMs);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
