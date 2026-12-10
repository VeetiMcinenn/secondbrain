// Markdown rendering with [[wiki links]], #tags and safe output: raw HTML in
// notes is shown as text and javascript: URLs are dropped.
import { Marked, type Token, type Tokens } from 'marked';

export interface LinkTarget {
  id: string | null;
  title: string;
}

export type Resolver = (title: string) => LinkTarget;

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

const SAFE_URL = /^(https?:|mailto:|tel:|#|\/(?!\/)|\.{0,2}\/)/i;

interface WikiToken extends Tokens.Generic {
  type: 'wikilink';
  target: string;
  heading: string | null;
  alias: string | null;
}

interface TagToken extends Tokens.Generic {
  type: 'hashtag';
  tag: string;
}

/** A task marker line, also inside blockquotes: the group ends just before the box's [ ] / [x]. */
const TASK_LINE_RE = /^([ \t]*(?:>[ \t]?)*[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)[ xX]\]/gm;

/** Task list items in the order the renderer numbers their checkboxes (depth first). */
function countTasks(tokens: Token[] | undefined): number {
  let count = 0;
  for (const token of tokens ?? []) {
    if (token.type === 'list_item' && (token as Tokens.ListItem).task) count++;
    if (token.type === 'list') count += countTasks((token as Tokens.List).items);
    else count += countTasks((token as Tokens.Generic).tokens);
  }
  return count;
}

/**
 * Source offsets of the character inside each task's box ("[ ]" / "[x]"), in
 * the same order as the rendered checkboxes' data-task numbers. Tasks are
 * found from marked's own block tokens, so a task in a code block is skipped
 * and one in a blockquote counts.
 */
export function taskOffsets(body: string): number[] {
  const offsets: number[] = [];
  let at = 0;
  for (const token of new Marked({ gfm: true, breaks: true, async: false }).lexer(body)) {
    const start = body.indexOf(token.raw, at);
    if (start === -1) break;
    at = start + token.raw.length;
    const wanted = countTasks([token]);
    if (!wanted) continue;
    const found: number[] = [];
    for (const m of token.raw.matchAll(TASK_LINE_RE)) found.push(start + (m.index ?? 0) + m[1].length);
    // Should never differ; if it does, prefer the first ones over shifting later tasks.
    for (let i = 0; i < wanted; i++) offsets.push(found[i] ?? -1);
  }
  return offsets;
}

/** Toggle the n-th rendered task checkbox in a markdown body. */
export function toggleTask(body: string, n: number): string {
  const text = body.includes('\r') ? body.replace(/\r\n?/g, '\n') : body;
  const at = taskOffsets(text)[n];
  if (at === undefined || at < 0) return body;
  const next = text[at] === ' ' ? 'x' : ' ';
  return text.slice(0, at) + next + text.slice(at + 1);
}

/** Render markdown to HTML. `resolve` maps a [[title]] to an item (id null = ghost link). */
export function renderMarkdown(body: string, resolve: Resolver): string {
  const marked = new Marked({ gfm: true, breaks: true, async: false });
  let taskIndex = 0;
  marked.use({
    extensions: [
      {
        name: 'wikilink',
        level: 'inline',
        start: (src: string) => {
          const i = src.indexOf('[[');
          return i === -1 ? undefined : i;
        },
        tokenizer(src: string): WikiToken | undefined {
          const m = /^!?\[\[([^\[\]|#^\n]+?)(?:#([^\[\]|\n]*))?(?:\|([^\[\]\n]*))?\]\]/.exec(src);
          if (!m) return undefined;
          return { type: 'wikilink', raw: m[0], target: m[1].trim(), heading: m[2]?.trim() || null, alias: m[3]?.trim() || null };
        },
        renderer(token) {
          const t = token as WikiToken;
          const target = resolve(t.target);
          const label = escapeHtml(t.alias ?? (t.heading ? `${t.target} › ${t.heading}` : t.target));
          const title = escapeHtml(target.title);
          if (target.id) {
            return `<a class="wikilink" href="#/item/${encodeURIComponent(target.id)}" data-id="${escapeHtml(target.id)}" title="${title}">${label}</a>`;
          }
          return `<a class="wikilink ghost" href="#/new?title=${encodeURIComponent(target.title)}" data-ghost="${title}" title="${title} (not created yet)">${label}</a>`;
        },
      },
      {
        name: 'hashtag',
        level: 'inline',
        start: (src: string) => {
          const m = /(^|[\s(])#[\p{L}\p{N}_]/u.exec(src);
          return m ? m.index + m[1].length : undefined;
        },
        tokenizer(src: string): TagToken | undefined {
          const m = /^#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/u.exec(src);
          if (!m || /^\d+$/.test(m[1])) return undefined;
          return { type: 'hashtag', raw: m[0], tag: m[1] };
        },
        renderer(token) {
          const t = token as TagToken;
          const tag = t.tag.toLowerCase();
          return `<a class="tag" href="#/tag/${encodeURIComponent(tag)}">#${escapeHtml(t.tag)}</a>`;
        },
      },
    ],
    renderer: {
      html(token) {
        return escapeHtml(token.text);
      },
      checkbox(token) {
        const n = taskIndex++;
        return `<input type="checkbox"${token.checked ? ' checked' : ''} data-task="${n}" aria-label="Toggle task"> `;
      },
      link(token) {
        const text = this.parser.parseInline(token.tokens);
        if (!SAFE_URL.test(token.href)) return text;
        const external = /^https?:/i.test(token.href);
        const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
        const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : '';
        return `<a href="${escapeHtml(token.href)}"${title}${attrs}>${text}</a>`;
      },
      image(token) {
        if (!/^(https?:|\/|\.{0,2}\/)/i.test(token.href)) return escapeHtml(token.text);
        return `<img src="${escapeHtml(token.href)}" alt="${escapeHtml(token.text)}" loading="lazy">`;
      },
    },
  });
  return marked.parse(body) as string;
}
