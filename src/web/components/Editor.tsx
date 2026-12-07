// Markdown editor: a plain textarea (fast, works with every keyboard layout)
// plus [[ autocomplete for linking items. Ctrl+click a [[link]] to open it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { titleKey } from '../../core/text.ts';
import { useI18n } from '../app/i18n.ts';
import { itemPath, navigate } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { fuzzyRank } from '../lib/fuzzy.ts';
import { Icon, TYPE_ICON } from './Icon.tsx';

interface LinkQuery {
  start: number; // index of the opening [[
  query: string;
}

/** The unfinished [[link the caret is in, if any. */
function linkQueryAt(text: string, caret: number): LinkQuery | null {
  const before = text.slice(0, caret);
  const open = before.lastIndexOf('[[');
  if (open === -1) return null;
  const inside = before.slice(open + 2);
  if (/[\]\n[|#]/.test(inside) || inside.length > 80) return null;
  return { start: open, query: inside };
}

/** Title of the complete [[link]] around a position, if any. */
function linkAt(text: string, pos: number): string | null {
  const open = text.lastIndexOf('[[', pos);
  if (open === -1) return null;
  const close = text.indexOf(']]', open);
  if (close === -1 || close + 2 < pos) return null;
  const inner = text.slice(open + 2, close);
  if (inner.includes('\n')) return null;
  return inner.split(/[|#]/)[0].trim() || null;
}

/** Pixel position of a caret inside a textarea (mirror-div technique). */
function caretCoordinates(el: HTMLTextAreaElement, position: number): { top: number; left: number; height: number } {
  const div = document.createElement('div');
  const style = getComputedStyle(el);
  for (const prop of [
    'boxSizing', 'width', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth',
    'tabSize', 'textIndent', 'wordSpacing',
  ] as const) {
    div.style[prop] = style[prop];
  }
  div.style.position = 'absolute';
  div.style.visibility = 'hidden';
  div.style.whiteSpace = 'pre-wrap';
  div.style.overflowWrap = 'break-word';
  div.textContent = el.value.slice(0, position);
  const span = document.createElement('span');
  span.textContent = el.value.slice(position) || '.';
  div.appendChild(span);
  document.body.appendChild(div);
  const result = { top: span.offsetTop - el.scrollTop, left: span.offsetLeft, height: parseFloat(style.lineHeight) || 20 };
  div.remove();
  return result;
}

export function Editor({
  value,
  onChange,
  onDone,
  autoFocus = false,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  onDone?: () => void;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  useStore();
  const { t, typeName } = useI18n();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<LinkQuery | null>(null);
  const [index, setIndex] = useState(0);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  // Grow with the content.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);

  useEffect(() => {
    if (autoFocus && ref.current) {
      ref.current.focus();
      ref.current.setSelectionRange(ref.current.value.length, ref.current.value.length);
    }
  }, [autoFocus]);

  const options = useMemo(() => {
    if (!query) return [];
    const items = store.list().sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return fuzzyRank(query.query, items, (i) => i.title, 8);
  }, [query, store.version]);
  const exact = query ? options.some((o) => titleKey(o.title) === titleKey(query.query)) : true;
  const showCreate = !!query && query.query.trim() !== '' && !exact;
  const total = options.length + (showCreate ? 1 : 0);

  const refreshQuery = () => {
    const el = ref.current;
    if (!el) return;
    const q = el.selectionStart === el.selectionEnd ? linkQueryAt(el.value, el.selectionStart) : null;
    setQuery(q);
    setIndex(0);
    if (q) {
      const c = caretCoordinates(el, q.start);
      setPos({ top: c.top + c.height + 4, left: Math.min(c.left, el.clientWidth - 280) });
    }
  };

  const insert = (title: string) => {
    const el = ref.current;
    if (!el || !query) return;
    const caret = el.selectionStart;
    const after = el.value.slice(caret);
    const skip = after.startsWith(']]') ? 2 : 0;
    const text = `${el.value.slice(0, query.start)}[[${title}]]${after.slice(skip)}`;
    const newCaret = query.start + title.length + 4;
    onChange(text);
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(newCaret, newCaret);
    });
  };

  const choose = (i: number) => {
    if (!query) return;
    if (i < options.length) insert(options[i].title);
    else if (showCreate) insert(query.query.trim());
  };

  return (
    <div className="editor">
      <textarea
        ref={ref}
        className="editor-input"
        value={value}
        spellCheck
        placeholder={placeholder ?? t('item.placeholder')}
        onChange={(e) => {
          onChange(e.target.value);
          requestAnimationFrame(refreshQuery);
        }}
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey) {
            const title = linkAt(e.currentTarget.value, e.currentTarget.selectionStart);
            if (title) {
              const target = store.titleIndex.get(titleKey(title))?.[0];
              navigate(target ? itemPath(target.id) : `/new?title=${encodeURIComponent(title)}`);
              return;
            }
          }
          refreshQuery();
        }}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
        onKeyDown={(e) => {
          if (query && total > 0) {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setIndex((i) => Math.min(total - 1, i + 1));
              return;
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((i) => Math.max(0, i - 1));
              return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              choose(index);
              return;
            }
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (query) setQuery(null);
            else onDone?.();
            return;
          }
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onDone?.();
            return;
          }
          if (e.key === 's' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault(); // autosaves anyway; don't open the browser's save dialog
          }
        }}
      />
      {query && total > 0 && (
        <ul className="autocomplete" style={{ top: pos.top, left: Math.max(0, pos.left) }} role="listbox">
          {options.map((item, i) => (
            <li
              key={item.id}
              role="option"
              aria-selected={i === index}
              className={i === index ? 'selected' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(i);
              }}
            >
              <Icon name={TYPE_ICON[item.type]} size={14} />
              <span className="picker-label">{item.title}</span>
              <span className="picker-type">{typeName(item.type)}</span>
            </li>
          ))}
          {showCreate && (
            <li
              role="option"
              aria-selected={index === options.length}
              className={index === options.length ? 'selected create' : 'create'}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(options.length);
              }}
            >
              <Icon name="plus" size={14} />
              <span className="picker-label">{t('link.create', { title: query.query.trim() })}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
