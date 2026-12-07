// The AI assistant's pure parts: choosing what to send (keywords, context),
// the prompts, and reading the model's answers. No network here; the server
// (src/server/ai.ts) does the calls. Everything is plain text so it can be
// tested without a model.
import type { Item } from './types.ts';

/** Common words that do not help find anything (English and Finnish). */
const STOPWORDS = new Set(
  (
    'the and for are but not you all any can had her was one our out has have him his how its may new now old see way who did does doing ' +
    'what when where which while with would about after again also because been before being between both could each from into just more ' +
    'most other over same should some such than that their them then there these they this those through under until very were your ' +
    'yours i me my we us it is am be do to of in on at by or as an a if so no up tell show give find know list make need want please ' +
    'ja tai se ne he me te hän minä sinä mikä mitä mitkä missä mistä mihin milloin miten miksi kuka ketkä kenen kuinka onko oli olen ' +
    'olet ole ovat olla ollut on ei en et emme ette eivät että kun jos niin kuin myös vain vielä jo nyt sitten sen sitä siitä siihen ' +
    'tämä tämän tätä tässä tästä tähän nämä näitä ne niitä noin hyvin paljon kaikki joka jotka jonka joita minun sinun meidän teidän ' +
    'heidän mun mulla mulle sun sulla minulla minulle minua sinulla sinulle kerro näytä anna etsi listaa haluan pitää täytyy voi voin ' +
    'voisitko pitäisi mulla onko'
  ).split(/\s+/),
);

/** Shorten long words a little so word-start search also finds other forms (luennot → luenn…, tehtävät → tehtäv…). */
function stem(word: string): string {
  return word.length >= 7 ? word.slice(0, word.length - 2) : word;
}

/**
 * The words worth searching for in a question or a note: no stop words, no
 * very short words, most frequent first, at most `max`.
 */
export function keywords(text: string, max = 10): string[] {
  const counts = new Map<string, { n: number; first: number }>();
  let i = 0;
  for (const m of text.toLowerCase().normalize('NFC').matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)) {
    const word = m[0].replace(/['’-]+$/, '');
    if ([...word].length < 3 || STOPWORDS.has(word) || /^\d+$/.test(word)) continue;
    const key = stem(word);
    const entry = counts.get(key);
    if (entry) entry.n++;
    else counts.set(key, { n: 1, first: i++ });
  }
  return [...counts.entries()]
    .sort((a, b) => b[1].n - a[1].n || a[1].first - b[1].first)
    .slice(0, max)
    .map(([w]) => w);
}

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max).trimEnd()} …`;
}

const attr = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replace(/\s+/g, ' ');

/**
 * One item for a prompt: its title and the facts that matter as attributes,
 * the body inside. The tags keep items apart even when bodies contain
 * markdown headings of their own.
 */
export function itemForPrompt(item: Item, maxBody = 1500): string {
  const facts: [string, string][] = [['title', item.title], ['type', item.type]];
  if (item.status) facts.push(['status', item.status]);
  if (item.due) facts.push(['due', item.due]);
  if (item.start) facts.push(['when', item.end && item.end !== item.start ? `${item.start} – ${item.end}` : item.start]);
  if (item.rrule) facts.push(['repeats', item.rrule]);
  if (item.tags.length) facts.push(['tags', item.tags.join(', ')]);
  const location = item.props.location;
  if (typeof location === 'string' && location) facts.push(['location', location]);
  const body = clip(item.body, maxBody).replaceAll('</item>', '<\\/item>');
  return `<item ${facts.map(([k, v]) => `${k}="${attr(v)}"`).join(' ')}>${body ? `\n${body}\n` : ''}</item>`;
}

export interface Prompt {
  system: string;
  user: string;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function todayLine(today: string, tz: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `Today is ${weekday} ${d}.${m}.${y}, time zone ${tz}.`;
}

export function summarizePrompt(item: Item): Prompt {
  return {
    system:
      'You summarize a note from the user\'s personal knowledge base for quick review. Reply with 3–6 short markdown bullet points: the key ideas, ' +
      'decisions, dates and open questions. Keep [[wiki links]] that matter. Write in the language of the note. No title, no preamble.',
    user: itemForPrompt(item, 20_000),
  };
}

export function linkPrompt(item: Item, candidates: Item[]): Prompt {
  const list = candidates.map((c, i) => `[${i + 1}] ${c.title} (${c.type})${c.body.trim() ? `: ${clip(c.body.replace(/\s+/g, ' '), 300)}` : ''}`).join('\n');
  return {
    system:
      'You help connect notes in a personal knowledge base. Given a note and numbered candidate items, pick the candidates that are ' +
      'genuinely related to the note: the same topic, project, course or person, or a useful reference. Pick at most 5, best first. ' +
      'Reply with JSON only, no other text, as an array like [{"n": 2, "reason": "both cover graph search"}]. ' +
      'Each reason is at most 12 words, in the language of the note. Reply [] if none is related.',
    user: `# The note\n${itemForPrompt(item, 4000)}\n\n# Candidates\n${list}`,
  };
}

export interface LinkSuggestion {
  id: string;
  title: string;
  type: string;
  reason: string;
}

/** Read the model's JSON answer; tolerates code fences and text around the array. */
export function parseLinkSuggestions(text: string, candidates: Item[]): LinkSuggestion[] {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: LinkSuggestion[] = [];
  for (const entry of data) {
    const n = typeof entry === 'number' ? entry : Number((entry as { n?: unknown })?.n);
    const candidate = Number.isInteger(n) ? candidates[n - 1] : undefined;
    if (!candidate || out.some((s) => s.id === candidate.id)) continue;
    const reason = typeof (entry as { reason?: unknown })?.reason === 'string' ? clip((entry as { reason: string }).reason, 160) : '';
    out.push({ id: candidate.id, title: candidate.title, type: candidate.type, reason });
    if (out.length === 5) break;
  }
  return out;
}

export interface Agenda {
  /** Open tasks that are overdue or due soon. */
  tasks: Item[];
  /** Upcoming occurrences: [start, end, item]. */
  events: { start: string; end: string | null; item: Item }[];
}

export function askPrompt(question: string, items: Item[], agenda: Agenda, today: string, tz: string, budget = 24_000): Prompt {
  const parts: string[] = [];
  let used = 0;
  for (const item of items) {
    const text = itemForPrompt(item);
    if (used + text.length > budget && parts.length > 0) break;
    parts.push(text);
    used += text.length;
  }
  const taskLines = agenda.tasks.map((t) => `- due ${t.due}: ${t.title}${t.status ? ` (${t.status})` : ''}`);
  const eventLines = agenda.events.map((e) => `- ${e.start}${e.end && e.end !== e.start ? ` – ${e.end}` : ''}: ${e.item.title}`);
  return {
    system:
      'You are the assistant inside Second Brain, the user\'s personal notes, tasks and calendar app. Answer the question using only ' +
      'the agenda and the <item> elements given. Cite every item you use by its title attribute, exactly, as [[title]]; headings ' +
      'inside an item are not titles. If they do not contain the answer, say so in one sentence and suggest what to search for. ' +
      'Be brief. Answer in the language of the question. ' +
      `${todayLine(today, tz)} Dates in the data are YYYY-MM-DD; write them as d.M.yyyy, times as 24-hour HH:mm.`,
    user:
      `# Agenda\nOpen tasks, overdue or due in the next 14 days:\n${taskLines.join('\n') || '- none'}\n` +
      `Events in the next 7 days:\n${eventLines.join('\n') || '- none'}\n\n` +
      `# Items that match the question\n${parts.join('\n\n') || '(none found)'}\n\n# Question\n${question.trim()}`,
  };
}

/**
 * Turn citations of titles that do not exist into plain text, so a made-up
 * [[link]] in an answer cannot create a new note when clicked.
 */
export function unlinkUnknown(answer: string, exists: (title: string) => boolean): string {
  return answer.replace(/\[\[([^\]|#]+)((?:[#|][^\]]*)?)\]\]/g, (whole, title: string, rest: string) => {
    if (exists(title.trim())) return whole;
    return rest.startsWith('|') ? rest.slice(1) : title;
  });
}

/** Items the answer cites with [[Title]] (case-insensitive), in order of first mention. */
export function citedItems(answer: string, items: Item[]): Item[] {
  const byTitle = new Map(items.map((i) => [i.title.toLowerCase(), i]));
  const out: Item[] = [];
  for (const m of answer.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)) {
    const item = byTitle.get(m[1].trim().toLowerCase());
    if (item && !out.includes(item)) out.push(item);
  }
  return out;
}
