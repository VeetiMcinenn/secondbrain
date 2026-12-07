// Rendered markdown with working [[links]]: ghost links create the item on
// click, task checkboxes toggle in the source, plain clicks start editing.
import { useMemo } from 'react';
import { maskCode, titleKey } from '../../core/text.ts';
import { itemPath, navigate } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { renderMarkdown } from '../lib/markdown.ts';

const TASK_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/gm;

/** Toggle the n-th "- [ ]" checkbox in a markdown body. */
export function toggleTask(body: string, n: number): string {
  const masked = maskCode(body);
  let count = 0;
  for (const m of masked.matchAll(TASK_RE)) {
    if (count++ === n) {
      const at = (m.index ?? 0) + m[1].length;
      const next = body[at] === ' ' ? 'x' : ' ';
      return body.slice(0, at) + next + body.slice(at + 1);
    }
  }
  return body;
}

/** Create the item behind a ghost link (a note) and open it. */
export function createFromGhost(title: string): void {
  const existing = store.titleIndex.get(titleKey(title))?.[0];
  const item = existing ?? store.create({ type: 'note', title });
  navigate(itemPath(item.id));
}

export function MarkdownView({
  body,
  onChange,
  onEdit,
  emptyText,
}: {
  body: string;
  onChange?: (body: string) => void;
  onEdit?: () => void;
  emptyText?: string;
}) {
  const s = useStore();
  const html = useMemo(
    () =>
      renderMarkdown(body, (title) => {
        const item = s.titleIndex.get(titleKey(title))?.[0];
        return item ? { id: item.id, title: item.title } : { id: null, title };
      }),
    [body, s.version],
  );

  if (!body.trim()) {
    return (
      <div className="markdown empty-body" onClick={onEdit} role="button" tabIndex={0}>
        {emptyText}
      </div>
    );
  }

  return (
    <div
      className="markdown"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const target = e.target as HTMLElement;
        const ghost = target.closest('a.wikilink.ghost') as HTMLAnchorElement | null;
        if (ghost) {
          e.preventDefault();
          createFromGhost(ghost.dataset.ghost ?? ghost.textContent ?? '');
          return;
        }
        if (target instanceof HTMLInputElement && target.dataset.task !== undefined) {
          e.preventDefault();
          onChange?.(toggleTask(body, Number(target.dataset.task)));
          return;
        }
        if (target.closest('a, button, input, summary')) return;
        if (window.getSelection()?.isCollapsed !== false) onEdit?.();
      }}
    />
  );
}
