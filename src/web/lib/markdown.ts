// Markdown rendering with [[wiki links]], #tags and safe output: raw HTML in
// notes is shown as text and javascript: URLs are dropped.
import { Marked, type Tokens } from 'marked';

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
