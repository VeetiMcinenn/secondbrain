// Read-only calendar subscriptions: iCalendar feeds (a university timetable,
// Google Calendar's secret iCal address, …) fetched every half hour and shown
// in the calendar next to your own events. They are not items: nothing is
// written to the vault, and they cannot be edited here (copy one to your own
// calendar to link notes to it). The last copy of each feed is kept in
// <data>/subscriptions/, so the calendar still shows them offline.
import { lookup as dnsLookup } from 'node:dns/promises';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { BlockList, isIP } from 'node:net';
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
  /** An error code (see FeedErrorCode, `http:<status>` for HTTP errors), translated by the web app. */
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
const MAX_REDIRECTS = 5;
/** At most this many occurrences per event, and in one answer overall. */
const MAX_PER_EVENT = 500;
export const MAX_OCCURRENCES = 5000;

/**
 * Why a feed could not be added or fetched. The web app translates these;
 * HTTP errors are `http:<status>`.
 */
export type FeedErrorCode =
  | 'missing'
  | 'invalid'
  | 'scheme'
  | 'duplicate'
  | 'unreachable'
  | 'timeout'
  | 'not-ics'
  | 'too-large'
  | 'redirect-blocked'
  | 'too-many-redirects'
  | `http:${number}`;

export class FeedError extends Error {
  readonly code: FeedErrorCode;
  constructor(code: FeedErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** webcal:// → https://; only http(s) feeds are allowed. */
export function feedUrl(url: string): string {
  const text = url.trim().replace(/^webcals?:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new FeedError('invalid', 'not a valid address');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new FeedError('scheme', 'the address must start with https://, http:// or webcal://');
  return parsed.toString();
}

/** The address as saved: checked and normalised, keeping webcal:// (which may mean plain http). */
export function normalizeUrl(url: string): string {
  const https = feedUrl(url);
  return /^webcal:\/\//i.test(url.trim()) ? `webcal://${https.slice('https://'.length)}` : https;
}

/** The addresses to try, in order: webcal:// is tried as https:// first, then as http://. */
export function feedUrls(url: string): string[] {
  const first = feedUrl(url);
  return /^webcal:\/\//i.test(url.trim()) ? [first, `http://${first.slice('https://'.length)}`] : [first];
}

/** The same feed whatever the scheme: used to refuse duplicates. */
function sameFeedKey(url: string): string {
  const u = new URL(feedUrl(url));
  u.hash = '';
  return `${u.host}${u.pathname}${u.search}`;
}

// Loopback, private, link-local, carrier-grade NAT (Tailscale) and other
// non-public ranges. A feed may live on such an address when it is typed in
// directly, but a redirect from elsewhere may not lead there.
const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(net, prefix, 'ipv6');

/** Whether an IP address (v4 or v6, as Node prints it) is loopback, private or link-local. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
  const kind = isIP(ip);
  if (kind === 4) return blocked.check(ip, 'ipv4');
  if (kind !== 6) return true; // not an address: refuse
  // IPv4-mapped and IPv4-compatible forms (::ffff:7f00:1, ::ffff:127.0.0.1, ::7f00:1).
  const mapped = /^::(?:ffff:)?(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(ip);
  if (mapped) {
    const v4 = mapped[1] ?? (() => {
      const n = (parseInt(mapped[2], 16) << 16) | parseInt(mapped[3], 16);
      return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
    })();
    return blocked.check(v4, 'ipv4');
  }
  return blocked.check(ip, 'ipv6');
}

export type Lookup = (host: string) => Promise<string[]>;
const defaultLookup: Lookup = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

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
  private readonly lookup: Lookup;
  private readonly timeoutMs: number;

  constructor(store: Store, options: { dataDir: string; fetch?: typeof fetch; lookup?: Lookup; timeoutMs?: number }) {
    this.store = store;
    this.dir = join(options.dataDir, 'subscriptions');
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.lookup = options.lookup ?? defaultLookup;
    this.timeoutMs = options.timeoutMs ?? 20_000;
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

  /** Refuse a redirect to a loopback, private or link-local address (also when a name resolves to one). */
  private async checkRedirect(target: URL): Promise<void> {
    if (target.protocol !== 'https:' && target.protocol !== 'http:') throw new FeedError('redirect-blocked', 'the feed redirects to a non-web address');
    const host = target.hostname.replace(/^\[|\]$/g, '');
    let addresses: string[];
    if (isIP(host)) addresses = [host];
    else {
      try {
        addresses = await this.lookup(host);
      } catch {
        throw new FeedError('unreachable', `could not find ${host}`);
      }
    }
    if (!addresses.length || addresses.some(isPrivateAddress)) throw new FeedError('redirect-blocked', 'the feed redirects to a local or private address');
  }

  /** Fetch one address: redirects followed by hand (and checked), the body read up to 20 MB. */
  private async fetchOnce(url: string, signal: AbortSignal): Promise<string> {
    let current = new URL(url);
    for (let hop = 0; ; hop++) {
      let res: Response;
      try {
        res = await this.fetcher(current.toString(), {
          headers: { accept: 'text/calendar, */*;q=0.5', 'user-agent': 'SecondBrain (read-only calendar subscription)' },
          signal,
          redirect: 'manual',
        });
      } catch (err) {
        if (signal.aborted) throw new FeedError('timeout', 'no answer in time');
        throw new FeedError('unreachable', (err as Error).message);
      }
      if (res.status >= 300 && res.status < 400 && res.headers.has('location')) {
        await res.body?.cancel().catch(() => {});
        if (hop >= MAX_REDIRECTS) throw new FeedError('too-many-redirects', 'too many redirects');
        let next: URL;
        try {
          next = new URL(res.headers.get('location')!, current);
        } catch {
          throw new FeedError('redirect-blocked', 'the feed redirects to an invalid address');
        }
        await this.checkRedirect(next);
        current = next;
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new FeedError(`http:${res.status}`, `the server answered ${res.status}`);
      }
      return readLimited(res, signal);
    }
  }

  /** Download a feed (webcal:// tried as https, then http) and check it is iCalendar. */
  private async download(url: string): Promise<string> {
    const candidates = feedUrls(url);
    for (let i = 0; ; i++) {
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(this.timeoutMs)]);
      try {
        const text = await this.fetchOnce(candidates[i], signal);
        if (!text.includes('BEGIN:VCALENDAR')) throw new FeedError('not-ics', 'this address does not return an iCalendar (.ics) feed');
        return text;
      } catch (err) {
        // Only an unreachable https:// (e.g. a plain-http server) falls back to http://.
        if (err instanceof FeedError && err.code === 'unreachable' && i + 1 < candidates.length) continue;
        throw err;
      } finally {
        controller.abort();
      }
    }
  }

  private saveFeed(id: string, text: string): SubscriptionStatus {
    const count = this.ingest(id, text);
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.cacheFile(id), text);
    const status = { ok: true, error: null, events: count, fetchedAt: new Date().toISOString() };
    this.status.set(id, status);
    return status;
  }

  async refresh(id: string): Promise<SubscriptionStatus> {
    const sub = this.list().find((s) => s.id === id);
    if (!sub) throw new Error('no such subscription');
    const previous = this.statusOf(id);
    try {
      return this.saveFeed(id, await this.download(sub.url));
    } catch (err) {
      const status = { ...previous, ok: false, error: errorCode(err) };
      this.status.set(id, status);
      return status;
    }
  }

  async refreshAll(): Promise<void> {
    await Promise.all(this.list().filter((s) => s.enabled).map((s) => this.refresh(s.id)));
  }

  async add(input: { name?: unknown; url?: unknown; color?: unknown }): Promise<{ subscription: Subscription; status: SubscriptionStatus }> {
    if (typeof input.url !== 'string' || !input.url.trim()) throw new FeedError('missing', 'the address is missing');
    const url = normalizeUrl(input.url);
    const key = sameFeedKey(url);
    const isDuplicate = () => this.list().some((s) => {
      try {
        return sameFeedKey(s.url) === key;
      } catch {
        return false;
      }
    });
    if (isDuplicate()) throw new FeedError('duplicate', 'this calendar is already subscribed');
    // Fetch first: an address that does not give a calendar is not saved.
    const text = await this.download(url);
    if (isDuplicate()) throw new FeedError('duplicate', 'this calendar is already subscribed');
    const subscription: Subscription = {
      id: newId(),
      name: typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 80) : new URL(feedUrl(url)).host,
      url,
      color: typeof input.color === 'string' && input.color ? input.color : 'gray',
      enabled: true,
    };
    this.save([...this.list(), subscription]);
    return { subscription, status: this.saveFeed(subscription.id, text) };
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

  /**
   * Occurrences of all enabled subscriptions overlapping [from, to] (local dates):
   * at most 500 per event and MAX_OCCURRENCES in all (the rest is left out).
   */
  occurrences(from: string, to: string): ExternalOccurrence[] {
    const out: ExternalOccurrence[] = [];
    outer: for (const sub of this.list()) {
      if (!sub.enabled) continue;
      for (const event of this.events.get(sub.id) ?? []) {
        if (out.length >= MAX_OCCURRENCES) break outer;
        const series = { start: event.start!, end: event.end ?? null, rrule: event.rrule ?? null, exdates: event.exdates ?? [] };
        for (const occ of occurrencesBetween(series, from, to, this.store.tz, Math.min(MAX_PER_EVENT, MAX_OCCURRENCES - out.length))) {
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

/** The error code kept in a subscription's status. */
function errorCode(err: unknown): string {
  if (err instanceof FeedError) return err.code;
  return (err as Error)?.name === 'TimeoutError' ? 'timeout' : 'unreachable';
}

/** Read a response body, stopping as soon as it passes MAX_BYTES (checked first against content-length). */
async function readLimited(res: Response, signal: AbortSignal): Promise<string> {
  const tooLarge = () => new FeedError('too-large', 'the feed is larger than 20 MB');
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BYTES) {
    await res.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof FeedError) throw err;
    if (signal.aborted) throw new FeedError('timeout', 'no answer in time');
    throw new FeedError('unreachable', (err as Error).message);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
