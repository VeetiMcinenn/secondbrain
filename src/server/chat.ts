// Runs the assistant chat's tools against your data (src/core/chat.ts has
// the definitions). Reading tools answer the model; show_items and the
// create_* tools also add cards to the reply the user sees. Everything a tool
// returned gets a short ref (r1, r2…) so the model can show or link it.
import {
  eventInput,
  noteInput,
  taskInput,
  ToolInputError,
  whenText,
  type ChatEntry,
  type ChatPart,
} from '../core/chat.ts';
import { occurrencesBetween } from '../core/recurrence.ts';
import { addDays, isDate } from '../core/time.ts';
import { isOpenTask, ITEM_TYPES, type Item, type ItemInput } from '../core/types.ts';
import { ValidationError } from '../core/items.ts';
import { NotFoundError, type Store } from '../storage/store.ts';
import type { ExternalOccurrence } from './subscriptions.ts';

export interface ChatToolsOptions {
  store: Store;
  /** Subscribed calendars' events (left out in tests that do not need them). */
  external?: (from: string, to: string) => ExternalOccurrence[];
}

const MAX_DAYS = 31;

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max).trimEnd()} …`;
}

const location = (item: Item): string | null => (typeof item.props.location === 'string' && item.props.location.trim() ? item.props.location.trim() : null);

export class ChatTools {
  /** The reply's cards (and text, added by the caller in order). */
  readonly parts: ChatPart[] = [];
  private readonly store: Store;
  private readonly external: (from: string, to: string) => ExternalOccurrence[];
  private readonly refs = new Map<string, ChatEntry>();

  constructor(options: ChatToolsOptions) {
    this.store = options.store;
    this.external = options.external ?? (() => []);
  }

  /** What a ref (or an item id) stands for, for links and show_items. */
  resolve(ref: string): ChatEntry | null {
    const known = this.refs.get(ref);
    if (known) return known;
    const item = this.store.get(ref);
    return item && !item.deletedAt ? this.entryOf(item) : null;
  }

  addText(text: string): void {
    const t = text.trim();
    if (!t) return;
    const last = this.parts.at(-1);
    if (last?.kind === 'text') last.text = `${last.text}\n\n${t}`;
    else this.parts.push({ kind: 'text', text: t });
  }

  /** Runs one tool call; the result goes back to the model as JSON. */
  run(name: string, input: unknown): { result: unknown; error: boolean } {
    const args = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    try {
      switch (name) {
        case 'agenda':
          return { result: this.agenda(args), error: false };
        case 'search':
          return { result: this.search(args), error: false };
        case 'get_item':
          return { result: this.getItem(args), error: false };
        case 'show_items':
          return { result: this.show(args), error: false };
        case 'create_task':
          return { result: this.create(taskInput(args), args), error: false };
        case 'create_event':
          return { result: this.create(eventInput(args, this.store.tz), args), error: false };
        case 'create_note':
          return { result: this.create(noteInput(args), args), error: false };
        default:
          return { result: { error: `Unknown tool ${name}` }, error: true };
      }
    } catch (err) {
      // Bad arguments and validation problems go back to the model so it can fix them.
      const known = err instanceof ToolInputError || err instanceof ValidationError || err instanceof NotFoundError;
      if (!known) throw err;
      return { result: { error: (err as Error).message }, error: true };
    }
  }

  private remember(entry: ChatEntry): string {
    const ref = `r${this.refs.size + 1}`;
    this.refs.set(ref, entry);
    return ref;
  }

  private entryOf(item: Item, occurrence?: { start: string; end: string | null }): ChatEntry {
    return {
      id: item.id,
      type: item.type,
      title: item.title,
      start: occurrence?.start ?? item.start,
      end: occurrence ? occurrence.end : item.end,
      due: item.due,
      status: item.status,
      location: location(item),
      calendar: null,
    };
  }

  /** The facts the model needs about an entry, with its ref. */
  private brief(entry: ChatEntry): Record<string, unknown> {
    const out: Record<string, unknown> = { ref: this.remember(entry), type: entry.type, title: entry.title };
    if (entry.start) out.start = entry.start;
    if (entry.end && entry.end !== entry.start) out.end = entry.end;
    if (entry.due) out.due = entry.due;
    if (entry.status) out.status = entry.status;
    if (entry.location) out.location = entry.location;
    if (entry.calendar) out.calendar = entry.calendar;
    return out;
  }

  private agenda(args: Record<string, unknown>): unknown {
    const from = typeof args.from === 'string' ? args.from.slice(0, 10) : '';
    const to = typeof args.to === 'string' ? args.to.slice(0, 10) : '';
    if (!isDate(from) || !isDate(to)) throw new ToolInputError('from and to must be YYYY-MM-DD');
    if (to < from) throw new ToolInputError('to is before from');
    if (to > addDays(from, MAX_DAYS - 1)) throw new ToolInputError(`At most ${MAX_DAYS} days at a time`);
    const today = this.store.today();
    const all = this.store.all().filter((i) => !i.deletedAt);

    const events: ChatEntry[] = [];
    for (const item of all) {
      if (item.type !== 'event' || !item.start) continue;
      for (const o of occurrencesBetween({ start: item.start, end: item.end, rrule: item.rrule, exdates: item.exdates }, from, to, this.store.tz, 200)) {
        events.push(this.entryOf(item, { start: o.start, end: o.end }));
      }
    }
    const own = new Set(events.map((e) => `${e.start}|${e.title.toLowerCase()}`));
    for (const o of this.external(from, to)) {
      // An event both imported and subscribed counts once.
      if (own.has(`${o.start}|${o.title.toLowerCase()}`)) continue;
      events.push({ id: null, type: 'event', title: o.title, start: o.start, end: o.end, due: null, status: null, location: o.location, calendar: o.calendarName });
    }
    events.sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));

    const inRange = (v: string | null): boolean => !!v && v.slice(0, 10) >= from && v.slice(0, 10) <= to;
    const tasks = all
      .filter((i) => i.type === 'task' && isOpenTask(i) && (inRange(i.due) || inRange(i.start) || (from <= today && today <= to && !!i.due && i.due.slice(0, 10) < today)))
      .sort((a, b) => (a.due ?? a.start ?? '9').localeCompare(b.due ?? b.start ?? '9'))
      .slice(0, 60);

    return {
      from,
      to,
      events: events.slice(0, 120).map((e) => this.brief(e)),
      tasks: tasks.map((t) => ({ ...this.brief(this.entryOf(t)), ...(t.due && t.due.slice(0, 10) < today ? { overdue: true } : {}) })),
      ...(events.length > 120 ? { note: `Only the first 120 of ${events.length} events; ask for a shorter range.` } : {}),
    };
  }

  private search(args: Record<string, unknown>): unknown {
    const query = typeof args.query === 'string' ? args.query.trim().slice(0, 200) : '';
    if (!query) throw new ToolInputError('query is required');
    const type = typeof args.type === 'string' && (ITEM_TYPES as readonly string[]).includes(args.type) ? args.type : null;
    const seen = new Set<string>();
    const hits: { item: Item; snippet: string | null }[] = [];
    const add = (item: Item, snippet: string | null) => {
      if (seen.has(item.id) || item.deletedAt || (type && item.type !== type)) return;
      seen.add(item.id);
      hits.push({ item, snippet });
    };
    for (const h of this.store.search(query, { limit: 20 }).hits) add(h.item, h.snippet?.replace(/[\u0001\u0002]/g, '') ?? null);
    // Any-word retrieval finds more when the exact search does not.
    if (hits.length < 10) for (const item of this.store.related(query.split(/\s+/), { limit: 20 })) add(item, null);
    return {
      results: hits.slice(0, 10).map(({ item, snippet }) => ({
        ...this.brief(this.entryOf(item)),
        id: item.id,
        ...(item.tags.length ? { tags: item.tags } : {}),
        snippet: clip(snippet ?? item.body.replace(/\s+/g, ' '), 240) || undefined,
      })),
    };
  }

  private getItem(args: Record<string, unknown>): unknown {
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    const item = this.store.get(this.refs.get(id)?.id ?? id);
    if (!item || item.deletedAt) throw new ToolInputError(`No item with id ${id}`);
    const parent = item.parentId ? this.store.get(item.parentId) : null;
    return {
      ...this.brief(this.entryOf(item)),
      id: item.id,
      ...(item.rrule ? { repeats: item.rrule } : {}),
      ...(item.tags.length ? { tags: item.tags } : {}),
      ...(parent ? { belongs_to: parent.title } : {}),
      body: clip(item.body, 6000),
    };
  }

  private show(args: Record<string, unknown>): unknown {
    const refs = Array.isArray(args.refs) ? args.refs.filter((r): r is string => typeof r === 'string') : [];
    const entries: ChatEntry[] = [];
    const unknown: string[] = [];
    for (const ref of refs.slice(0, 100)) {
      const entry = this.resolve(ref.trim());
      if (entry) entries.push(entry);
      else unknown.push(ref);
    }
    if (entries.length === 0) throw new ToolInputError(`None of these refs is known: ${refs.join(', ') || '(none given)'}`);
    const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim().slice(0, 120) : null;
    this.parts.push({ kind: 'items', title, entries });
    return { shown: entries.length, ...(unknown.length ? { unknown_refs: unknown } : {}) };
  }

  private create(input: ItemInput, args: Record<string, unknown>): unknown {
    let warning: string | undefined;
    const parentTitle = typeof args.parent === 'string' ? args.parent.trim() : '';
    if (parentTitle) {
      const parent = this.store.findByTitle(parentTitle).find((i) => !i.deletedAt);
      if (parent) input.parentId = parent.id;
      else warning = `No item titled "${parentTitle}"; created without it.`;
    }
    const item = this.store.create(input);
    this.parts.push({ kind: 'created', id: item.id, itemType: item.type, title: item.title, when: whenText(item) });
    return { created: { ...this.brief(this.entryOf(item)), id: item.id }, ...(warning ? { warning } : {}) };
  }
}
