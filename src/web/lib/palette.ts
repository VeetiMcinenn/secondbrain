// The command palette's matching and ranking, kept free of React so it can be
// tested. Typing jumps to items, views and actions; ">" lists only actions,
// "#" only tags; a date opens the calendar there; the last entry always runs
// the full search.
import { parseDateInput } from '../../core/dateinput.ts';
import { CLOSED_STATUSES, type Item } from '../../core/types.ts';
import { fuzzyScore } from './fuzzy.ts';

/** `I` is the icon name type (kept generic so this file needs no React). */
export interface Command<I extends string = string> {
  id: string;
  /** In the interface language. */
  label: string;
  /** More words that find it (the other language, synonyms). */
  keywords?: string[];
  icon: I;
  /** Keyboard shortcut shown next to it. */
  keys?: string;
  run: () => void;
}

export type PaletteEntry<C extends Command = Command> =
  | { kind: 'command'; command: C }
  | { kind: 'item'; item: Item; recent: boolean }
  | { kind: 'tag'; tag: string; count: number }
  | { kind: 'date'; date: string; time: string | null }
  | { kind: 'search'; query: string };

export interface PaletteInput<C extends Command = Command> {
  query: string;
  commands: C[];
  /** Live (not deleted) items. */
  items: Item[];
  tags: [string, number][];
  /** Recently opened item ids, newest first. */
  recent: string[];
  today: string;
}

const MAX_ITEMS = 10;
const MAX_COMMANDS = 5;
/** Commands only match on a whole run of letters (prefix, word start or inside), not scattered letters. */
const COMMAND_MIN = 400;

function commandScore(query: string, command: Command): number {
  return Math.max(fuzzyScore(query, command.label), ...(command.keywords ?? []).map((k) => fuzzyScore(query, k)));
}

export function paletteEntries<C extends Command>(input: PaletteInput<C>): PaletteEntry<C>[] {
  const query = input.query.trim();
  const recentRank = new Map(input.recent.map((id, i) => [id, i]));

  if (query.startsWith('>')) {
    const q = query.slice(1).trim();
    const commands = q
      ? input.commands
          .map((command) => ({ command, score: commandScore(q, command) }))
          .filter((x) => x.score >= 0)
          .sort((a, b) => b.score - a.score)
          .map((x) => x.command)
      : input.commands;
    return commands.map((command): PaletteEntry<C> => ({ kind: 'command', command }));
  }

  if (query.startsWith('#')) {
    const q = query.slice(1);
    const tags = input.tags
      .map(([tag, count]) => ({ tag, count, score: q ? fuzzyScore(q, tag) : count }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score || b.count - a.count)
      .slice(0, MAX_ITEMS);
    const entries: PaletteEntry<C>[] = tags.map(({ tag, count }) => ({ kind: 'tag', tag, count }));
    if (q) entries.push({ kind: 'search', query });
    return entries;
  }

  if (!query) {
    const byId = new Map(input.items.map((i) => [i.id, i]));
    const recent = input.recent
      .map((id) => byId.get(id))
      .filter((i): i is Item => !!i)
      .slice(0, 6);
    return [
      ...recent.map((item): PaletteEntry<C> => ({ kind: 'item', item, recent: true })),
      ...input.commands.map((command): PaletteEntry<C> => ({ kind: 'command', command })),
    ];
  }

  type Scored = { entry: PaletteEntry<C>; score: number };
  const scored: Scored[] = [];
  const commands = input.commands
    .map((command) => ({ command, score: commandScore(query, command) }))
    .filter((x) => x.score >= COMMAND_MIN)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_COMMANDS);
  for (const { command, score } of commands) scored.push({ entry: { kind: 'command', command }, score: score + 25 });

  const items: Scored[] = [];
  for (const item of input.items) {
    let score = fuzzyScore(query, item.title);
    if (score < 0) continue;
    const rank = recentRank.get(item.id);
    if (rank !== undefined) score += 40 - rank;
    if (CLOSED_STATUSES.has(item.status ?? '')) score -= 150;
    items.push({ entry: { kind: 'item', item, recent: rank !== undefined }, score });
  }
  items.sort((a, b) => b.score - a.score);
  scored.push(...items.slice(0, MAX_ITEMS));
  scored.sort((a, b) => b.score - a.score);

  const entries = scored.map((s) => s.entry);
  const date = /\d|^\p{L}{2,}$/u.test(query) ? parseDateInput(query, input.today) : null;
  if (date) entries.push({ kind: 'date', date: date.date, time: date.time });
  entries.push({ kind: 'search', query });
  return entries;
}
