// Today: the home page. A header line (the date, then small chips: what is
// next, the weather, the inbox, today's note, exams…) over the day's sections:
// the timeline and the task list side by side on a wide screen. Features add
// chips and sections in features.tsx; Customize picks what shows on this
// device and in what order.
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNow } from '../app/hooks.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { useStore } from '../app/store.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { ItemRow } from '../components/ui.tsx';
import { DaylightStrip } from '../components/daylight.tsx';
import { useStyle } from '../app/style.ts';
import { ago, longDate, weekLabel } from '../lib/format.ts';
import { layoutPrefs, moveSection, parseLayout, resolveLayout, type Layout } from '../lib/today.ts';

export interface TodayPart {
  key: string;
  /** Its name in Customize. */
  label: MessageKey;
  render: () => ReactNode;
  /** Off until turned on in Customize. */
  defaultHidden?: boolean;
}

/** The page's sections, in their default order. On a wide screen the first shown one gets the left column. */
export const todaySections: TodayPart[] = [];

/** Small chips under the date (they render nothing when they have nothing to say). */
export const todayChips: TodayPart[] = [];

/** Other switches in Customize; features read them with useTodayOption(key). */
export const todayOptions: Omit<TodayPart, 'render'>[] = [];

// ── Layout, remembered per device ───────────────────────────────────

const STORAGE = 'sb.today.layout.v1';
const listeners = new Set<() => void>();
let raw: string | null = null;
try {
  raw = localStorage.getItem(STORAGE);
} catch {
  /* private mode: nothing stored */
}

const allParts = () => [...todaySections, ...todayChips, ...todayOptions];

function saveLayout(layout: Layout | null): void {
  raw = layout ? JSON.stringify(layoutPrefs(layout, allParts())) : null;
  try {
    if (raw) localStorage.setItem(STORAGE, raw);
    else localStorage.removeItem(STORAGE);
  } catch {
    /* not stored, still applied until reload */
  }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useTodayLayout(): Layout {
  const stored = useSyncExternalStore(subscribe, () => raw);
  return useMemo(() => resolveLayout(parseLayout(stored), todaySections, [...todayChips, ...todayOptions]), [stored]);
}

/** Whether a Customize switch (an option, chip or section key) is on. */
export function useTodayOption(key: string): boolean {
  return useTodayLayout().visible.has(key);
}

// ── The page ────────────────────────────────────────────────────────

export function TodayView() {
  const s = useStore();
  const { t, lang } = useI18n();
  const today = s.today();
  const layout = useTodayLayout();
  const [customizing, setCustomizing] = useState(false);
  const style = useStyle();
  const sections = layout.order.map((key) => todaySections.find((x) => x.key === key)).filter((x): x is TodayPart => !!x && layout.visible.has(x.key));
  const chips = todayChips.filter((c) => layout.visible.has(c.key));
  const [first, ...rest] = sections;
  const section = (part: TodayPart) => (
    <section key={part.key} className={`today-section today-${part.key}`}>
      {part.render()}
    </section>
  );

  return (
    <div className="view today">
      <header className="view-header today-header">
        <span className="today-daynum" aria-hidden="true">
          {Number(today.slice(8, 10))}
        </span>
        <h1>{longDate(today, lang)}</h1>
        <span className="subtitle">{weekLabel(today, lang)}</span>
        <span className="spacer" />
        <button className={`button ghost small today-customize${customizing ? ' active' : ''}`} aria-expanded={customizing} onClick={() => setCustomizing((v) => !v)}>
          <Icon name="layers" size={14} /> {t('today.customize')}
        </button>
      </header>
      {customizing && <Customize layout={layout} onClose={() => setCustomizing(false)} />}
      {(style === 'daylight' || style === 'aurora') && <DaylightStrip />}
      {chips.length > 0 && (
        <div className="today-chips">
          {chips.map((chip) => (
            <Fragment key={chip.key}>{chip.render()}</Fragment>
          ))}
        </div>
      )}
      <div className="today-grid">
        <div className="today-col">{first && section(first)}</div>
        <div className="today-col">{rest.map(section)}</div>
      </div>
      {sections.length === 0 && <p className="muted">{t('today.allHidden')}</p>}
    </div>
  );
}

/**
 * A chip in the header line: a link, a button, or plain text. `tone` colours
 * it (warn: needs attention). With `details`, clicking opens them below the
 * chips, and Escape or a click elsewhere closes them.
 */
export function TodayChip({
  icon,
  emoji,
  href,
  onClick,
  tone,
  title,
  details,
  children,
}: {
  icon?: IconName;
  emoji?: string;
  href?: string;
  onClick?: () => void;
  tone?: 'warn' | 'accent' | 'muted';
  title?: string;
  details?: () => ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const body = (
    <>
      {icon && <Icon name={icon} size={14} />}
      {emoji && <span aria-hidden="true">{emoji}</span>}
      <span className="today-chip-text">{children}</span>
    </>
  );
  const cls = `today-chip${tone ? ` ${tone}` : ''}${open ? ' open' : ''}`;
  if (details) {
    return (
      <span className="today-chip-wrap" ref={ref}>
        <button type="button" className={cls} title={title} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {body}
          <Icon name="down" size={12} className="today-chip-caret" />
        </button>
        {open && <div className="today-chip-details">{details()}</div>}
      </span>
    );
  }
  if (href) {
    return (
      <a className={cls} href={href} title={title}>
        {body}
      </a>
    );
  }
  if (onClick) {
    return (
      <button type="button" className={cls} title={title} onClick={onClick}>
        {body}
      </button>
    );
  }
  return (
    <span className={cls} title={title}>
      {body}
    </span>
  );
}

/** Customize: turn sections, chips and options on or off, and order the sections (this device only). */
function Customize({ layout, onClose }: { layout: Layout; onClose: () => void }) {
  const { t } = useI18n();
  const toggle = (key: string) => {
    const visible = new Set(layout.visible);
    if (visible.has(key)) visible.delete(key);
    else visible.add(key);
    saveLayout({ order: layout.order, visible });
  };
  const move = (key: string, dir: -1 | 1) => saveLayout({ order: moveSection(layout.order, key, dir), visible: layout.visible });
  const check = (part: Omit<TodayPart, 'render'>) => (
    <label className="check" key={part.key}>
      <input type="checkbox" checked={layout.visible.has(part.key)} onChange={() => toggle(part.key)} /> {t(part.label)}
    </label>
  );
  return (
    <section className="panel today-customize-panel">
      <h3>
        <Icon name="layers" size={14} /> {t('today.customize')}
        <span className="spacer" />
        <button className="icon-button" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
      </h3>
      <div className="today-customize-cols">
        <div>
          <h4>{t('today.cz.sections')}</h4>
          <ol className="today-customize-order">
            {layout.order.map((key, i) => {
              const part = todaySections.find((x) => x.key === key)!;
              return (
                <li key={key}>
                  {check(part)}
                  <span className="spacer" />
                  <button className="icon-button" disabled={i === 0} aria-label={t('today.cz.up')} title={t('today.cz.up')} onClick={() => move(key, -1)}>
                    <Icon name="down" size={13} className="flip-up" />
                  </button>
                  <button
                    className="icon-button"
                    disabled={i === layout.order.length - 1}
                    aria-label={t('today.cz.down')}
                    title={t('today.cz.down')}
                    onClick={() => move(key, 1)}
                  >
                    <Icon name="down" size={13} />
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="muted small">{t('today.cz.columns')}</p>
        </div>
        <div>
          <h4>{t('today.cz.chips')}</h4>
          <div className="today-customize-checks">{todayChips.map(check)}</div>
          {todayOptions.length > 0 && (
            <>
              <h4>{t('today.cz.options')}</h4>
              <div className="today-customize-checks">{todayOptions.map(check)}</div>
            </>
          )}
        </div>
      </div>
      <p className="muted small today-customize-foot">
        {t('today.cz.device')}{' '}
        <button className="button ghost small" onClick={() => saveLayout(null)}>
          {t('today.cz.reset')}
        </button>
      </p>
    </section>
  );
}

// ── Sections and chips that belong to the page itself ───────────────

/** Recently edited items (off by default: Notes and Ctrl+K list them too). */
export function RecentlyEdited() {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow();
  const today = s.today();
  const recent = s
    .list((i) => !i.inbox && i.type !== 'period')
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(0, 8);
  return (
    <div className="panel">
      <h3>{t('today.recent')}</h3>
      <ul className="rows compact">
        {recent.map((item) => (
          <ItemRow key={item.id} item={item} meta={<span>{ago(item.updatedAt, now, lang, today, s.tz)}</span>} />
        ))}
      </ul>
    </div>
  );
}

/** Items waiting in the inbox (nothing when it is empty). */
export function InboxChip() {
  const s = useStore();
  const { t } = useI18n();
  const n = s.list((i) => i.inbox).length;
  if (n === 0) return null;
  return (
    <TodayChip icon="inbox" href="#/inbox" title={t('today.inbox')}>
      {t('today.chip.inbox', { n })}
    </TodayChip>
  );
}
