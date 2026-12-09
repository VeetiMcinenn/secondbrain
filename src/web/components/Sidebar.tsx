// Navigation. Each view is one click (or one shortcut) away.
import { useEffect, useState } from 'react';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { useRoute } from '../app/router.ts';
import { useStore } from '../app/store.ts';
import { Icon, type IconName } from './Icon.tsx';

export interface NavEntry {
  path: string;
  icon: IconName;
  label: MessageKey;
  keys?: string;
  count?: () => number;
  /** Shown only when this returns true. */
  visible?: () => boolean;
}

/** The main navigation; later milestones append their views here. */
export const NAV: NavEntry[] = [
  { path: '/', icon: 'sun', label: 'nav.today', keys: 'G T' },
  { path: '/inbox', icon: 'inbox', label: 'nav.inbox', keys: 'G I' },
  { path: '/notes', icon: 'note', label: 'nav.notes', keys: 'G N' },
];

export function Sidebar({ onCapture, onPalette }: { onCapture: () => void; onPalette: () => void }) {
  const s = useStore();
  const route = useRoute();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const inbox = s.list((i) => i.inbox).length;
  const tags = [...s.tagCounts].sort((a, b) => b[1] - a[1]).slice(0, 12);
  const active = (path: string) => (path === '/' ? route.path === '/' : route.path === path || route.path.startsWith(path + '/'));

  // The phone menu closes on navigation (also back and forward) and on Esc,
  // and the page under it does not scroll while it is open.
  useEffect(() => {
    setOpen(false);
  }, [route.path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('menu-open');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('menu-open');
    };
  }, [open]);

  return (
    <>
      <header className="phone-bar">
        <button
          type="button"
          className="menu-button icon-button"
          aria-label={t('nav.menu')}
          aria-expanded={open}
          aria-controls="main-nav"
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name="menu" size={18} />
        </button>
        <a className="phone-brand" href="#/">
          <span className="brand-mark" aria-hidden="true" />
          {t('app.name')}
        </a>
        <span className="spacer" />
        <button type="button" className="icon-button" aria-label={t('palette.open')} onClick={onPalette}>
          <Icon name="search" size={18} />
        </button>
        <button type="button" className="icon-button" aria-label={t('nav.capture')} onClick={onCapture}>
          <Icon name="zap" size={18} />
        </button>
      </header>
      {open && <div className="sidebar-backdrop" aria-hidden="true" onClick={() => setOpen(false)} />}
      <nav id="main-nav" className={`sidebar${open ? ' open' : ''}`} aria-label={t('nav.main')} onClick={() => setOpen(false)}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          {t('app.name')}
        </div>
        <button className="capture-button" onClick={onCapture} title="C">
          <Icon name="zap" size={15} />
          <span>{t('nav.capture')}</span>
          <kbd>C</kbd>
        </button>
        <button className="palette-button" onClick={onPalette} title="Ctrl+K">
          <Icon name="search" size={15} />
          <span>{t('palette.open')}</span>
          <kbd>Ctrl K</kbd>
        </button>
        <ul className="nav">
          {NAV.filter((entry) => !entry.visible || entry.visible()).map((entry) => (
            <li key={entry.path}>
              <a href={`#${entry.path}`} className={active(entry.path) ? 'active' : ''} aria-current={active(entry.path) ? 'page' : undefined} title={entry.keys}>
                <Icon name={entry.icon} />
                <span>{t(entry.label)}</span>
                {entry.path === '/inbox' && inbox > 0 && <span className="badge">{inbox}</span>}
                {entry.count && entry.count() > 0 && <span className="badge">{entry.count()}</span>}
              </a>
            </li>
          ))}
        </ul>
        {tags.length > 0 && (
          <div className="nav-tags">
            <div className="nav-heading">{t('nav.tags')}</div>
            {tags.map(([tag, count]) => (
              <a key={tag} href={`#/tag/${encodeURIComponent(tag)}`} className={route.path === `/tag/${tag}` ? 'active' : ''}>
                #{tag} <span className="muted">{count}</span>
              </a>
            ))}
          </div>
        )}
        <ul className="nav bottom">
          <li>
            <a href="#/settings" className={active('/settings') ? 'active' : ''}>
              <Icon name="settings" />
              <span>{t('nav.settings')}</span>
            </a>
          </li>
          <li>
            <a href="#/trash" className={active('/trash') ? 'active' : ''}>
              <Icon name="trash" />
              <span>{t('nav.trash')}</span>
            </a>
          </li>
        </ul>
      </nav>
    </>
  );
}
