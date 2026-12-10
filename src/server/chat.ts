// Runs the assistant chat's tools against your data (src/core/chat.ts has
// the definitions). Reading tools answer the model; show_items and the
// create_* tools also add cards to the reply the user sees. Everything a tool
// returned gets a short ref (r1, r2…) so the model can show or link it.
// delete_item, set_lights and light_scene change nothing themselves: they add
// a Confirm card, and the browser makes the change through the usual API when
// the user presses it (tool results can carry text from notes and subscribed
// calendars, which must not be able to act on their own).
import {
  eventInput,
  noteInput,
  taskInput,
  ToolInputError,
  whenText,
  type ChatEntry,
  type ChatPart,
  type ConfirmAction,
  type LightChange,
} from '../core/chat.ts';
import { fold } from '../core/commute.ts';
import { hexToXy, HueCommandError, mirekToHex, type HueGroup, type HueState, type LightCommand } from '../core/hue.ts';
import { HueError, type HueService } from './hue.ts';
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
  /** Philips Hue, when it is set up. */
  hue?: HueService | null;
  /** Item ids shown in the conversation's earlier cards (see conversationIds). */
  knownIds?: Iterable<string>;
}

/** White tones as mirek (warm ≈ 2200 K … daylight ≈ 6500 K). */
export const WHITE_MIREK: Record<string, number> = { warm: 454, neutral: 333, cool: 250, daylight: 153 };

/** Colour names the model may pass, in English and Finnish. */
export const COLOR_HEX: Record<string, string> = {
  red: '#ff3b30', punainen: '#ff3b30',
  orange: '#ff9500', oranssi: '#ff9500',
  yellow: '#ffd60a', keltainen: '#ffd60a',
  green: '#34c759', vihrea: '#34c759',
  cyan: '#32d2f5', turquoise: '#32d2f5', turkoosi: '#32d2f5',
  blue: '#0a84ff', sininen: '#0a84ff',
  purple: '#bf5af2', violet: '#bf5af2', violetti: '#bf5af2', lila: '#bf5af2',
  pink: '#ff2d92', pinkki: '#ff2d92', vaaleanpunainen: '#ff2d92', magenta: '#ff2d92', fuchsia: '#ff2d92',
};

const MAX_DAYS = 31;
const LIGHTS_WAIT = 'Not changed yet: the app shows the user a Confirm button. Tell them in one short sentence to confirm.';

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
  private readonly hue: HueService | null;
  private readonly refs = new Map<string, ChatEntry>();
  /** The rule-generated key of each repeating event occurrence agenda returned (exdates use it). */
  private readonly occurrenceKeys = new Map<ChatEntry, string>();
  /** Raw ids a tool returned in this answer, or the conversation's cards showed: the only ids accepted. */
  private readonly knownIds: Set<string>;

  constructor(options: ChatToolsOptions) {
    this.store = options.store;
    this.external = options.external ?? (() => []);
    this.hue = options.hue ?? null;
    this.knownIds = new Set(options.knownIds ?? []);
  }

  /**
   * What a ref (or a known item id) stands for, for links, show_items and
   * delete_item. An id the model did not get from a tool is not accepted.
   */
  resolve(ref: string): ChatEntry | null {
    const known = this.refs.get(ref);
    if (known) return known;
    if (!this.knownIds.has(ref)) return null;
    const item = this.store.get(ref);
    return item && !item.deletedAt ? this.entryOf(item) : null;
  }

  /** True when the reply contains a change already made (an item created). */
  changed(): boolean {
    return this.parts.some((p) => p.kind === 'created');
  }

  addText(text: string): void {
    const t = text.trim();
    if (!t) return;
    const last = this.parts.at(-1);
    if (last?.kind === 'text') last.text = `${last.text}\n\n${t}`;
    else this.parts.push({ kind: 'text', text: t });
  }

  /** Runs one tool call; the result goes back to the model as JSON. */
  async run(name: string, input: unknown): Promise<{ result: unknown; error: boolean }> {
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
        case 'delete_item':
          return { result: this.remove(args), error: false };
        case 'lights_status':
          return { result: await this.lightsStatus(), error: false };
        case 'set_lights':
          return { result: await this.setLights(args), error: false };
        case 'light_scene':
          return { result: await this.lightScene(args), error: false };
        default:
          return { result: { error: `Unknown tool ${name}` }, error: true };
      }
    } catch (err) {
      // Bad arguments and validation problems go back to the model so it can fix them.
      const known =
        err instanceof ToolInputError || err instanceof ValidationError || err instanceof NotFoundError || err instanceof HueError || err instanceof HueCommandError;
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
        const entry = this.entryOf(item, { start: o.start, end: o.end });
        if (item.rrule) this.occurrenceKeys.set(entry, o.key);
        events.push(entry);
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
        id: this.known(item.id),
        ...(item.tags.length ? { tags: item.tags } : {}),
        snippet: clip(snippet ?? item.body.replace(/\s+/g, ' '), 240) || undefined,
      })),
    };
  }

  private getItem(args: Record<string, unknown>): unknown {
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    const entryId = id ? this.resolve(id)?.id : null;
    const item = entryId ? this.store.get(entryId) : null;
    if (!item || item.deletedAt) throw new ToolInputError(`No item known as ${id || '(no id)'}; use a ref or id that agenda, search or an earlier card gave`);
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

  private remove(args: Record<string, unknown>): unknown {
    const ref = typeof args.ref === 'string' ? args.ref.trim() : '';
    const entry = ref ? this.resolve(ref) : null;
    if (!entry) throw new ToolInputError(`Nothing known as ${ref || '(no ref)'}; look it up with agenda or search first`);
    if (!entry.id) throw new ToolInputError(`"${entry.title}" comes from the subscribed calendar ${entry.calendar ?? ''}, which is read-only here; it cannot be removed.`);
    const item = this.store.require(entry.id);
    const scope = args.scope === 'this' || args.scope === 'all' ? args.scope : null;
    if (item.rrule && scope === null) {
      throw new ToolInputError(`"${item.title}" repeats (${item.rrule}). Ask the user whether to remove only this occurrence (scope "this") or the whole series (scope "all").`);
    }
    const waiting = 'Not removed yet: the app shows the user a Confirm button. Tell them in one short sentence that it waits for their confirmation.';
    if (item.rrule && scope === 'this') {
      const key = this.occurrenceKeys.get(entry);
      if (!key) throw new ToolInputError('To remove one occurrence, use the ref agenda returned for that day.');
      this.confirm({ kind: 'delete', id: item.id, itemType: item.type, title: item.title, when: entry.start, occurrence: key });
      return { awaiting_confirmation: { remove: item.title, occurrence: entry.start, the_rest_of_the_series: 'kept' }, note: waiting };
    }
    this.confirm({ kind: 'delete', id: item.id, itemType: item.type, title: item.title, when: whenText(item), occurrence: null });
    return { awaiting_confirmation: { remove: item.title, type: item.type, ...(item.rrule ? { whole_series: true } : {}) }, note: waiting };
  }

  private known(id: string): string {
    this.knownIds.add(id);
    return id;
  }

  /** Changes proposed in one reply share a Confirm card (one tap for all of them). */
  private confirm(action: ConfirmAction): void {
    const last = this.parts.at(-1);
    if (last?.kind === 'confirm') {
      const same = last.actions.some((a) => a.kind === action.kind && a.id === action.id && JSON.stringify(a) === JSON.stringify(action));
      if (!same) last.actions.push(action);
    } else {
      this.parts.push({ kind: 'confirm', actions: [action], status: 'pending', warnings: [] });
    }
  }

  // ── Lights ───────────────────────────────────────────────────────────

  private requireHue(): HueService {
    if (!this.hue) throw new ToolInputError('The Philips Hue lights are not set up in this app.');
    return this.hue;
  }

  private async lightsStatus(): Promise<unknown> {
    const state = await this.requireHue().state(true);
    const group = (g: HueGroup) => ({
      name: g.name,
      kind: g.kind,
      on: g.on,
      ...(g.brightness !== null ? { brightness: Math.round(g.brightness) } : {}),
      lights: g.lightIds.map((id) => state.lights.find((l) => l.id === id)?.name).filter(Boolean),
      ...(g.scenes.length ? { scenes: g.scenes.map((s) => s.name + (s.active ? ' (active)' : '')) } : {}),
    });
    return {
      rooms: state.rooms.map(group),
      zones: state.zones.map(group),
      lights: state.lights.map((l) => ({
        name: l.name,
        on: l.on,
        ...(l.brightness !== null ? { brightness: Math.round(l.brightness) } : {}),
        colors: l.color,
        white_tones: l.mirekRange !== null,
        ...(l.reachable ? {} : { reachable: false }),
      })),
    };
  }

  /** A room, zone or light by name; "all" for the whole home. */
  private findTarget(state: HueState, name: string): { what: LightChange['what']; name: string; id: string; colors: boolean } {
    const key = fold(name.trim());
    if (['all', 'kaikki', 'everything', 'kaikki valot', 'all lights'].includes(key)) {
      if (!state.allId) throw new ToolInputError('The bridge has no group for the whole home.');
      return { what: 'all', name: 'all', id: state.allId, colors: state.lights.some((l) => l.color) };
    }
    const candidates = [
      ...[...state.rooms, ...state.zones].filter((g) => g.groupedLightId).map((g) => ({
        what: g.kind as LightChange['what'],
        name: g.name,
        id: g.groupedLightId!,
        colors: g.lightIds.some((id) => state.lights.find((l) => l.id === id)?.color),
      })),
      ...state.lights.map((l) => ({ what: 'light' as const, name: l.name, id: l.id, colors: l.color })),
    ];
    const exact = candidates.filter((c) => fold(c.name) === key);
    const partial = exact.length ? exact : candidates.filter((c) => fold(c.name).includes(key) || key.includes(fold(c.name)));
    if (partial.length === 1 || (partial.length > 1 && exact.length >= 1)) return partial[0];
    const names = candidates.map((c) => `${c.name} (${c.what})`).join(', ');
    if (partial.length > 1) throw new ToolInputError(`"${name}" matches several: ${partial.map((c) => c.name).join(', ')}. Which one?`);
    throw new ToolInputError(`No room, zone or light called "${name}". There are: ${names}.`);
  }

  private async setLights(args: Record<string, unknown>): Promise<unknown> {
    const hue = this.requireHue();
    const targetName = typeof args.target === 'string' ? args.target : '';
    if (!targetName.trim()) throw new ToolInputError('target is required');
    const target = this.findTarget(await hue.state(), targetName);
    const command: LightCommand = {};
    let color: string | null = null;
    if (typeof args.on === 'boolean') command.on = args.on;
    if (args.brightness !== undefined && args.brightness !== null) command.brightness = Math.round(Number(args.brightness));
    if (typeof args.white === 'string' && args.white) {
      const mirek = WHITE_MIREK[args.white];
      if (!mirek) throw new ToolInputError('white must be warm, neutral, cool or daylight');
      command.mirek = mirek;
      color = mirekToHex(mirek);
    }
    if (typeof args.color === 'string' && args.color.trim()) {
      const raw = args.color.trim();
      const hex = /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : COLOR_HEX[fold(raw).replace(/\s+/g, '')];
      if (!hex) throw new ToolInputError(`Unknown colour "${raw}". Use one of: ${Object.keys(COLOR_HEX).filter((k) => /^[a-z]+$/.test(k)).slice(0, 8).join(', ')}, or #rrggbb.`);
      if (!target.colors) throw new ToolInputError(`${target.name} cannot show colours, only white tones.`);
      command.xy = hexToXy(hex);
      color = hex;
    }
    if (command.on === false && Object.keys(command).length > 1) delete command.on; // "dim to 20%" wins over a stray off
    if (Object.keys(command).length === 0) throw new ToolInputError('Say what to change: on, brightness, white or color.');
    const on = command.on ?? true;
    this.confirm({
      kind: 'lights',
      endpoint: target.what === 'light' ? 'light' : 'group',
      id: target.id,
      command,
      change: { name: target.name, what: target.what, on, brightness: command.brightness ?? null, color: on ? color : null, scene: null },
    });
    return { awaiting_confirmation: { target: target.name, kind: target.what, on, ...(command.brightness ? { brightness: command.brightness } : {}) }, note: LIGHTS_WAIT };
  }

  private async lightScene(args: Record<string, unknown>): Promise<unknown> {
    const hue = this.requireHue();
    const sceneName = typeof args.scene === 'string' ? fold(args.scene.trim()) : '';
    const roomName = typeof args.room === 'string' ? fold(args.room.trim()) : '';
    if (!sceneName) throw new ToolInputError('scene is required');
    const state = await hue.state();
    const all = [...state.rooms, ...state.zones].flatMap((g) => g.scenes.map((s) => ({ scene: s, group: g })));
    const inRoom = roomName ? all.filter((x) => fold(x.group.name).includes(roomName) || roomName.includes(fold(x.group.name))) : all;
    const exact = inRoom.filter((x) => fold(x.scene.name) === sceneName);
    const matches = exact.length ? exact : inRoom.filter((x) => fold(x.scene.name).includes(sceneName));
    if (matches.length === 0) {
      throw new ToolInputError(`No scene called "${args.scene}"${roomName ? ` in ${args.room}` : ''}. Scenes: ${all.map((x) => `${x.scene.name} (${x.group.name})`).join(', ') || 'none'}.`);
    }
    if (matches.length > 1) throw new ToolInputError(`Several scenes match: ${matches.map((x) => `${x.scene.name} (${x.group.name})`).join(', ')}. Which room?`);
    const { scene, group } = matches[0];
    this.confirm({ kind: 'lights', endpoint: 'scene', id: scene.id, command: null, change: { name: group.name, what: 'scene', on: true, brightness: null, color: null, scene: scene.name } });
    return { awaiting_confirmation: { scene: scene.name, room: group.name }, note: LIGHTS_WAIT };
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
    return { created: { ...this.brief(this.entryOf(item)), id: this.known(item.id) }, ...(warning ? { warning } : {}) };
  }
}
