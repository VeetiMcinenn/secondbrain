// Link helpers for the web app: resolve [[titles]] against the items in
// memory (so backlinks update instantly while typing) and build indexes.
import { linkTargets, titleKey } from '../../core/text.ts';
import type { Item, Link } from '../../core/types.ts';

export type TitleIndex = Map<string, Item[]>;

export function buildTitleIndex(items: Iterable<Item>): TitleIndex {
  const index: TitleIndex = new Map();
  for (const item of items) {
    const key = titleKey(item.title);
    const list = index.get(key);
    if (list) list.push(item);
    else index.set(key, [item]);
  }
  for (const list of index.values()) list.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  return index;
}

/** Resolve a title to an item, preferring ids the source already linked to. */
export function resolveTitle(index: TitleIndex, title: string, prefer: Set<string> = new Set()): Item | null {
  const list = index.get(titleKey(title));
  if (!list || list.length === 0) return null;
  return list.find((i) => prefer.has(i.id)) ?? list[0];
}

/** Mention links for a body, mirroring what the server stores. */
export function mentionLinks(sourceId: string, body: string, index: TitleIndex, previous: Link[] = []): Link[] {
  const prefer = new Set(previous.filter((l) => l.type === 'mention' && l.targetId).map((l) => l.targetId!));
  const links: Link[] = [];
  for (const title of linkTargets(body)) {
    const target = resolveTitle(index, title, prefer);
    if (target?.id === sourceId) continue;
    links.push({ sourceId, type: 'mention', targetId: target?.id ?? null, targetTitle: target?.title ?? title });
  }
  return links;
}

/** The line around the first [[link]] to a title, for backlink previews. */
export function mentionSnippet(body: string, title: string, max = 160): string {
  const key = titleKey(title);
  for (const line of body.split('\n')) {
    const re = /\[\[([^\[\]|#^\n]+)/g;
    for (const m of line.matchAll(re)) {
      if (titleKey(m[1]) === key) {
        const text = line
          .trim()
          .replace(/^[-*>#\s]+/, '')
          .replace(/\[\[([^\[\]|#]+)(?:#[^\[\]|]*)?(?:\|([^\[\]]+))?\]\]/g, (_m, target: string, alias?: string) => alias ?? target);
        return text.length > max ? text.slice(0, max - 1) + '…' : text;
      }
    }
  }
  return '';
}

/** Items whose body mentions the title as plain text (not as a [[link]]). */
export function unlinkedMentions(items: Iterable<Item>, target: Item, linked: Set<string>): Item[] {
  const key = titleKey(target.title);
  if (key.length < 3) return [];
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u');
  const out: Item[] = [];
  for (const item of items) {
    if (item.id === target.id || linked.has(item.id)) continue;
    const plain = item.body.toLowerCase().normalize('NFC').replace(/\[\[[^\]]*\]\]/g, ' ');
    if (re.test(plain)) out.push(item);
  }
  return out;
}

/** Turn the first plain-text occurrence of a title in a body into a [[link]]. */
export function linkFirstMention(body: string, title: string): string {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^\\p{L}\\p{N}\\[])(${escaped})(?=$|[^\\p{L}\\p{N}\\]])`, 'iu');
  return body.replace(re, (_m, pre: string, word: string) => `${pre}[[${word === title ? title : `${title}|${word}`}]]`);
}
