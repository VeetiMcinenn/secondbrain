// Small shared building blocks: modal dialog, toasts, item rows and links.
import { useEffect, useRef, type ReactNode } from 'react';
import type { Item } from '../../core/types.ts';
import { useI18n } from '../app/i18n.ts';
import { itemPath, navigate } from '../app/router.ts';
import { dismiss, useToasts } from '../app/toasts.ts';
import { itemLabel } from '../lib/format.ts';
import { Icon, TYPE_ICON } from './Icon.tsx';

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
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      previous?.focus?.();
    };
  }, [onClose]);
  return (
    <div className={`modal-backdrop${top ? ' top' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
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
