// The command palette (Ctrl+K): jump to any item, view, tag or date, or run an
// action. Matching and ranking live in lib/palette.ts.
import { useEffect, useMemo, useRef, useState } from 'react';
import { CLOSED_STATUSES, type ItemType } from '../../core/types.ts';
import { makeI18n, useI18n, type I18n, type MessageKey } from '../app/i18n.ts';
import { moveSelection } from '../app/keys.ts';
import { itemPath, navigate, type Route } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import { getStyle, setStyle } from '../app/style.ts';
import { STYLE_IDS } from '../lib/styles.ts';
import { dayLabel, dueLabel, itemLabel, timeLabel } from '../lib/format.ts';
import { paletteEntries, type Command, type PaletteEntry } from '../lib/palette.ts';
import { recentIds } from '../lib/recent.ts';
import { Icon, TYPE_ICON, type IconName } from './Icon.tsx';
import { NAV, type NavEntry } from './Sidebar.tsx';
import { Kbd, Modal } from './ui.tsx';

export type AppCommand = Command<IconName>;

export interface PaletteContext {
  route: Route;
  openCapture: () => void;
  openHelp: () => void;
}

/**
 * Later milestones add their own actions here. A provider gets the current
 * route and the interface language, plus the other language for keywords.
 */
export const commandProviders: ((ctx: PaletteContext, i18n: I18n, other: I18n) => AppCommand[])[] = [];

const NEW_TYPES: ItemType[] = ['note', 'task', 'event', 'project', 'person', 'resource'];
const EXTRA_VIEWS: NavEntry[] = [
  { path: '/search', icon: 'search', label: 'nav.search', keys: '/' },
  { path: '/settings', icon: 'settings', label: 'nav.settings', keys: 'G S' },
  { path: '/trash', icon: 'trash', label: 'nav.trash' },
];

function useCommands(ctx: PaletteContext): AppCommand[] {
  const s = useStore();
  const { t, typeName, lang } = useI18n();
  return useMemo(() => {
    const other = makeI18n(lang === 'fi' ? 'en' : 'fi');
    const both = (key: MessageKey, vars?: Record<string, string>) => ({ label: t(key, vars), keywords: [other.t(key, vars)] });
    const list: AppCommand[] = [];

    const current = ctx.route.parts[0] === 'item' ? s.get(ctx.route.parts[1]) : undefined;
    if (current && !current.deletedAt) {
      const title = current.title;
      if (current.type === 'task') {
        const key = CLOSED_STATUSES.has(current.status ?? '') ? 'palette.markOpen' : 'palette.markDone';
        list.push({ id: 'item-done', ...both(key, { title }), icon: 'task', run: () => store.toggleDone(current.id) });
      }
      list.push({
        id: 'item-linked',
        ...both('palette.linked', { title }),
        icon: 'link',
        run: () => navigate(`/search?q=${encodeURIComponent(`[[${title}]]`)}`),
      });
      list.push({
        id: 'item-copy-link',
        ...both('palette.copyLink', { title }),
        icon: 'link',
        run: () => {
          const link = `[[${title}]]`;
          navigator.clipboard?.writeText(link).then(
            () => toast(t('palette.copied', { link })),
            () => toast(link),
          );
        },
      });
      list.push({
        id: 'item-trash',
        ...both('palette.trash', { title }),
        icon: 'trash',
        run: () => {
          store.remove(current.id);
          navigate('/');
        },
      });
    }

    list.push({ id: 'capture', ...both('palette.capture'), icon: 'zap', keys: 'C', run: ctx.openCapture });
    list.push({ id: 'search', ...both('palette.search'), icon: 'search', keys: '/', run: () => navigate('/search') });
    for (const type of NEW_TYPES) {
      list.push({
        id: `new-${type}`,
        label: t('palette.new', { type: typeName(type).toLowerCase() }),
        keywords: [other.t('palette.new', { type: other.typeName(type).toLowerCase() })],
        icon: TYPE_ICON[type],
        keys: type === 'note' ? 'N' : undefined,
        run: () => {
          const item = store.create({ type, title: t('item.untitled'), ...(type === 'event' ? { start: s.today() } : {}) });
          navigate(itemPath(item.id));
        },
      });
    }
    for (const entry of [...NAV, ...EXTRA_VIEWS.filter((v) => !NAV.some((n) => n.path === v.path))]) {
      list.push({
        id: `goto-${entry.path}`,
        label: t('palette.goto', { view: t(entry.label) }),
        keywords: [t(entry.label), other.t(entry.label), other.t('palette.goto', { view: other.t(entry.label) })],
        icon: entry.icon,
        keys: entry.keys,
        run: () => navigate(entry.path),
      });
    }
    const dark = document.documentElement.dataset.theme === 'dark';
    list.push({
      id: 'theme',
      label: t(dark ? 'palette.light' : 'palette.dark'),
      keywords: [other.t(dark ? 'palette.light' : 'palette.dark'), 'theme', 'teema', 'dark', 'light', 'tumma', 'vaalea'],
      icon: 'eye',
      run: () => store.updateSettings({ theme: dark ? 'light' : 'dark' }),
    });
    for (const id of STYLE_IDS) {
      if (id === getStyle()) continue;
      list.push({
        id: `style-${id}`,
        label: t('palette.style', { name: t(`style.${id}` as MessageKey) }),
        keywords: [other.t('palette.style', { name: other.t(`style.${id}` as MessageKey) }), 'style', 'tyyli', 'theme', 'teema', id],
        icon: 'eye',
        run: () => setStyle(id),
      });
    }
    list.push({
      id: 'language',
      label: t('palette.language'),
      keywords: ['language', 'kieli', 'english', 'suomi', 'finnish'],
      icon: 'more',
      run: () => store.updateSettings({ language: lang === 'fi' ? 'en' : 'fi' }),
    });
    list.push({ id: 'shortcuts', ...both('palette.shortcuts'), icon: 'keyboard', keys: '?', run: ctx.openHelp });
    for (const provider of commandProviders) list.push(...provider(ctx, { t, typeName, lang }, other));
    const seen = new Set<string>();
    return list.filter((c) => !seen.has(c.id) && !!seen.add(c.id));
  }, [s.version, ctx.route, lang, s.settings.theme, getStyle()]);
}

export function CommandPalette({ ctx, onClose }: { ctx: PaletteContext; onClose: () => void }) {
  const s = useStore();
  const { t, typeName, lang } = useI18n();
  const commands = useCommands(ctx);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  // Recently opened items, minus the one on screen.
  const recent = useMemo(() => recentIds().filter((id) => !(ctx.route.parts[0] === 'item' && ctx.route.parts[1] === id)), []);
  const today = s.today();

  const entries = useMemo(
    () => paletteEntries({ query, commands, items: s.list(), tags: [...s.tagCounts], recent, today }),
    [query, commands, s.version],
  );
  const selected = Math.min(index, entries.length - 1);

  useEffect(() => {
    list.current?.children[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const choose = (entry: PaletteEntry<AppCommand> | undefined) => {
    if (!entry) return;
    onClose();
    // After the palette has closed and handed focus back, so dialogs opened by the action keep theirs.
    setTimeout(() => {
      switch (entry.kind) {
        case 'command':
          entry.command.run();
          break;
        case 'item':
          navigate(itemPath(entry.item.id));
          break;
        case 'tag':
          navigate(`/tag/${encodeURIComponent(entry.tag)}`);
          break;
        case 'date':
          navigate(`/calendar/day/${entry.date}`);
          break;
        case 'search':
          navigate(`/search?q=${encodeURIComponent(entry.query)}`);
          break;
      }
    }, 0);
  };

  const render = (entry: PaletteEntry<AppCommand>) => {
    switch (entry.kind) {
      case 'command':
        return (
          <>
            <Icon name={entry.command.icon} size={14} />
            <span className="picker-label">{entry.command.label}</span>
            {entry.command.keys && <Kbd>{entry.command.keys}</Kbd>}
          </>
        );
      case 'item': {
        const { item } = entry;
        const when = item.due ? dueLabel(item.due, today, lang) : item.start ? dayLabel(item.start, lang, today) : null;
        return (
          <>
            <Icon name={TYPE_ICON[item.type]} size={14} />
            <span className={`picker-label${CLOSED_STATUSES.has(item.status ?? '') ? ' done' : ''}`}>{itemLabel(item, lang)}</span>
            {when && <span className="picker-type">{when}</span>}
            <span className="picker-type">{entry.recent ? t('palette.recent') : typeName(item.type)}</span>
          </>
        );
      }
      case 'tag':
        return (
          <>
            <Icon name="tag" size={14} />
            <span className="picker-label">#{entry.tag}</span>
            <span className="picker-type">{entry.count}</span>
          </>
        );
      case 'date':
        return (
          <>
            <Icon name="calendar" size={14} />
            <span className="picker-label">
              {t('palette.openDate', { date: dayLabel(entry.date, lang, today) + (entry.time ? ` ${timeLabel(entry.time, lang)}` : '') })}
            </span>
          </>
        );
      case 'search':
        return (
          <>
            <Icon name="search" size={14} />
            <span className="picker-label">{t('palette.searchAll', { query: entry.query })}</span>
            <Kbd>Enter</Kbd>
          </>
        );
    }
  };

  const key = (entry: PaletteEntry<AppCommand>): string => {
    switch (entry.kind) {
      case 'command':
        return `c:${entry.command.id}`;
      case 'item':
        return `i:${entry.item.id}`;
      case 'tag':
        return `t:${entry.tag}`;
      case 'date':
        return `d:${entry.date}`;
      case 'search':
        return 's';
    }
  };

  return (
    <Modal onClose={onClose} label={t('palette.label')} top>
      <div className="picker palette">
        <input
          autoFocus
          className="picker-input"
          placeholder={t('palette.placeholder')}
          aria-label={t('palette.label')}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={entries.length ? `palette-${selected}` : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              choose(entries[selected]);
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const next = moveSelection(e.nativeEvent, selected, entries.length);
              if (next !== null) setIndex(next);
            }
          }}
        />
        <ul className="picker-list" role="listbox" id="palette-list" ref={list}>
          {entries.map((entry, i) => (
            <li
              key={key(entry)}
              id={`palette-${i}`}
              role="option"
              aria-selected={i === selected}
              className={`${i === selected ? 'selected' : ''} ${entry.kind}`}
              onMouseMove={() => i !== selected && setIndex(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(entry);
              }}
            >
              {render(entry)}
            </li>
          ))}
        </ul>
        <div className="palette-hint">{t('palette.hint')}</div>
      </div>
    </Modal>
  );
}
