// Small shared building blocks: modal dialog, toasts, item rows and links.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Item } from '../../core/types.ts';
import { useI18n } from '../app/i18n.ts';
import { itemPath, navigate } from '../app/router.ts';
import { dismiss, useToasts } from '../app/toasts.ts';
import { FOCUSABLE, trapTarget } from '../lib/focus.ts';
import { itemLabel } from '../lib/format.ts';
import { Icon, TYPE_ICON } from './Icon.tsx';

/** Open dialogs, the topmost last: only it handles Escape and Tab. */
const modals: HTMLElement[] = [];
/** Page parts made inert while a dialog is open. */
const inerted = new Set<Element>();

/** Make everything except the topmost dialog inert (no clicks, focus or screen reader). */
function syncInert(): void {
  for (const el of inerted) el.removeAttribute('inert');
  inerted.clear();
  const top = modals[modals.length - 1];
  if (!top) return;
  for (const child of Array.from(document.body.children)) {
    if (child === top || child.tagName === 'SCRIPT' || child.hasAttribute('inert')) continue;
    child.setAttribute('inert', '');
    inerted.add(child);
  }
}

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
}

/**
 * A modal dialog, rendered at the end of <body>. Focus moves into it and stays
 * there (Tab and Shift+Tab cycle, the page behind is inert), Escape closes the
 * topmost dialog, and focus goes back to where it was on close.
 */
export function Modal({
  onClose,
  label,
  children,
  wide = false,
  top = false,
}: {
  onClose: () => void;
  label: string;
  children: ReactNode;
  wide?: boolean;
  top?: boolean;
}) {
  const backdrop = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Read while rendering: by the time effects run, autoFocus has already moved focus inside.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    const layer = backdrop.current;
    const dialog = ref.current;
    if (!layer || !dialog) return;
    modals.push(layer);
    syncInert();
    if (!dialog.contains(document.activeElement)) (focusables(dialog)[0] ?? dialog).focus();
    const onKey = (e: KeyboardEvent) => {
      if (modals[modals.length - 1] !== layer) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close.current();
      } else if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        const list = focusables(dialog);
        const target = trapTarget(list.indexOf(document.activeElement as HTMLElement), list.length, e.shiftKey);
        if (target === null) return;
        e.preventDefault();
        (target < 0 ? dialog : list[target]).focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      modals.splice(modals.indexOf(layer), 1);
      syncInert();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return createPortal(
    <div ref={backdrop} className={`modal-backdrop${top ? ' top' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Toasts() {
  const toasts = useToasts();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span>{t.message}</span>
          {t.action && (
            <button
              className="toast-action"
              onClick={() => {
                t.action!.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="icon-button small" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Link to an item (or a ghost title) that navigates inside the app. */
export function ItemLink({ item, title }: { item?: Item; title?: string }) {
  const { t, lang } = useI18n();
  if (!item) {
    const ghost = title ?? '';
    return (
      <a className="wikilink ghost" href={`#/new?title=${encodeURIComponent(ghost)}`} title={t('item.ghost')}>
        {ghost}
      </a>
    );
  }
  return (
    <a className="item-link" href={`#${itemPath(item.id)}`}>
      <Icon name={TYPE_ICON[item.type]} size={14} />
      <span>{itemLabel(item, lang)}</span>
    </a>
  );
}

export function ItemRow({
  item,
  selected = false,
  meta,
  actions,
  onSelect,
}: {
  item: Item;
  selected?: boolean;
  meta?: ReactNode;
  actions?: ReactNode;
  onSelect?: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const { lang } = useI18n();
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  const snippet = item.body
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, '')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => alias ?? target)
    .replace(/[#*_>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return (
    <li
      ref={ref}
      className={`row${selected ? ' selected' : ''}`}
      aria-selected={selected}
      onMouseEnter={canHover ? onSelect : undefined}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button, a, input')) return;
        navigate(itemPath(item.id));
      }}
    >
      <Icon name={TYPE_ICON[item.type]} className="row-icon" />
      <div className="row-main">
        <div className="row-title">{itemLabel(item, lang)}</div>
        {(snippet || meta) && (
          <div className="row-meta">
            {meta}
            {meta && snippet ? <span className="dot">·</span> : null}
            {snippet && <span className="snippet">{snippet}</span>}
          </div>
        )}
      </div>
      {actions && <div className="row-actions">{actions}</div>}
    </li>
  );
}

export function TagChips({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <span className="chips">
      {tags.map((tag) => (
        <a key={tag} className="tag" href={`#/tag/${encodeURIComponent(tag)}`}>
          #{tag}
        </a>
      ))}
    </span>
  );
}

/**
 * True on devices with a real pointer that hovers. On a touch screen a
 * mouseenter handler that changes the row makes iOS treat the first tap as a
 * hover (it selects the row, and opening it takes a second tap), so lists
 * select rows on hover only where this is true.
 */
export const canHover = typeof matchMedia === 'function' && matchMedia('(hover: hover)').matches;

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd>{children}</kbd>;
}

export function EmptyState({ icon, children }: { icon: Parameters<typeof Icon>[0]['name']; children: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      <p>{children}</p>
    </div>
  );
}
