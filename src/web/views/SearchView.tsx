// Full-text search with filters. The query text is the single source of
// truth: filter buttons edit it, and it is kept in the address (#/search?q=…)
// so searches can be bookmarked and the back button works.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { parseSearchQuery } from '../../core/search.ts';
import { CLOSED_STATUSES, ITEM_TYPES, type Item, type ItemType } from '../../core/types.ts';
import { api } from '../app/api.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { isPlainKey, moveSelection, useKeydown } from '../app/keys.ts';
import { itemPath, navigate, type Route } from '../app/router.ts';
import { useStore } from '../app/store.ts';
import { Icon, TYPE_ICON } from '../components/Icon.tsx';
import { canHover, EmptyState, Kbd } from '../components/ui.tsx';
import { dayLabel, dueLabel, itemLabel, timeLabel } from '../lib/format.ts';
import { highlightTerms, snippetSegments, type Segment } from '../lib/highlight.ts';
import { filterValues, setFilter, toggleFilter } from '../lib/query-edit.ts';

interface Hit {
  id: string;
  score: number;
  snippet: string | null;
  inside: boolean;
}

interface Result {
  text: string;
  total: number;
  warnings: string[];
  hits: Hit[];
}

const PAGE = 50;
const STATES: [string | null, MessageKey][] = [
  [null, 'search.any'],
  ['open', 'search.open'],
  ['overdue', 'search.overdue'],
  ['done', 'search.done'],
];
const DATES: [string | null, MessageKey][] = [
  [null, 'search.any'],
  ['today', 'search.today'],
  ['week', 'search.week'],
  ['month', 'search.month'],
];
const HELP: [string, MessageKey][] = [
  ['graph theory', 'search.help.words'],
  ['"shortest path"', 'search.help.phrase'],
  ['heap -binary', 'search.help.exclude'],
  ['type:note', 'search.help.type'],
  ['#dsa', 'search.help.tag'],
  ['is:overdue', 'search.help.is'],
  ['date:week', 'search.help.date'],
  ['created:2026-12', 'search.help.created'],
  ['[[Data Structures]]', 'search.help.link'],
  ['in:"Data Structures"', 'search.help.in'],
];

function Marked({ segments }: { segments: Segment[] }) {
  return (
    <>
      {segments.map((s, i) => (s.mark ? <mark key={i}>{s.text}</mark> : <Fragment key={i}>{s.text}</Fragment>))}
    </>
  );
}

export function SearchView({ route }: { route: Route }) {
  const s = useStore();
  const { t, typeName, lang } = useI18n();
  const urlText = route.params.get('q') ?? '';
  const [text, setText] = useState(urlText);
  const [limit, setLimit] = useState(PAGE);
  const [result, setResult] = useState<Result | null>(null);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const written = useRef(urlText);
  const request = useRef(0);
  const today = s.today();

  // The address changed from outside (palette, back button): follow it.
  useEffect(() => {
    if (urlText !== written.current) {
      written.current = urlText;
      setText(urlText);
    }
  }, [urlText]);

  // Typing: update the address and ask the server, slightly debounced.
  useEffect(() => {
    const handle = setTimeout(() => {
      if (text !== written.current) {
        written.current = text;
        navigate(text ? `/search?q=${encodeURIComponent(text)}` : '/search', true);
      }
      const id = ++request.current;
      api<Omit<Result, 'text'>>('GET', `/api/search?q=${encodeURIComponent(text)}&limit=${limit}`).then(
        (r) => {
          if (id === request.current) setResult({ ...r, text });
        },
        () => {},
      );
    }, 120);
    return () => clearTimeout(handle);
  }, [text, limit, s.version]);

  useEffect(() => {
    setIndex(0);
    setLimit(PAGE);
  }, [text]);

  useEffect(() => {
    list.current?.querySelector('.search-hit.selected')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const query = useMemo(() => parseSearchQuery(text, today), [text, today]);
  const words = [...query.terms, ...query.phrases];
  const hits = (result?.hits ?? []).map((h) => ({ hit: h, item: s.get(h.id) })).filter((x): x is { hit: Hit; item: Item } => !!x.item);
  const types = filterValues(text, 'type');
  const state = filterValues(text, 'is')[0] ?? null;
  const date = filterValues(text, 'date')[0] ?? null;
  const tag = filterValues(text, 'tag')[0] ?? '';
  const tags = [...s.tagCounts].sort((a, b) => b[1] - a[1]).slice(0, 40);
  const empty = text.trim() === '';

  const edit = (next: string) => {
    setText(next);
    input.current?.focus();
  };
  const open = (i: number) => hits[i] && navigate(itemPath(hits[i].item.id));

  useKeydown((e) => {
    if (e.key === '/' && isPlainKey(e)) {
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
      return;
    }
    if (!isPlainKey(e) || (e.target instanceof HTMLElement && e.target.closest('button, a, select, summary'))) return;
    const next = moveSelection(e, index, hits.length);
    if (next !== null) {
      e.preventDefault();
      setIndex(next);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      open(index);
    }
  });

  return (
    <div className="view search-view">
      <header className="view-header">
        <h1>{t('nav.search')}</h1>
      </header>
      <div className="search-box">
        <Icon name="search" size={18} />
        <input
          ref={input}
          autoFocus
          type="search"
          value={text}
          placeholder={t('search.placeholder')}
          aria-label={t('nav.search')}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const next = moveSelection(e.nativeEvent, index, hits.length);
              if (next !== null) setIndex(next);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              open(index);
            } else if (e.key === 'Escape' && text === '') {
              e.currentTarget.blur();
            }
          }}
        />
        {!empty && (
          <button className="icon-button" aria-label={t('search.clear')} title={t('search.clear')} onClick={() => edit('')}>
            <Icon name="x" size={16} />
          </button>
        )}
      </div>

      <div className="search-filters">
        <div className="filter-row" role="group" aria-label={t('search.type')}>
          {ITEM_TYPES.map((type: ItemType) => (
            <button
              key={type}
              className={`filter-chip${types.includes(type) ? ' active' : ''}`}
              aria-pressed={types.includes(type)}
              onClick={() => edit(toggleFilter(text, 'type', type))}
            >
              <Icon name={TYPE_ICON[type]} size={13} />
              {typeName(type, true)}
            </button>
          ))}
        </div>
        <div className="filter-row">
          <div className="segmented small" role="group" aria-label={t('search.state')}>
            {STATES.map(([value, label]) => (
              <button key={label} className={state === value ? 'active' : ''} aria-pressed={state === value} onClick={() => edit(setFilter(text, 'is', value))}>
                {t(label)}
              </button>
            ))}
          </div>
          <div className="segmented small" role="group" aria-label={t('search.when')}>
            {DATES.map(([value, label]) => (
              <button key={label} className={date === value ? 'active' : ''} aria-pressed={date === value} onClick={() => edit(setFilter(text, 'date', value))}>
                {t(label)}
              </button>
            ))}
          </div>
          {tags.length > 0 && (
            <select className="filter-select" value={tag} aria-label={t('nav.tags')} onChange={(e) => edit(setFilter(text, 'tag', e.target.value || null))}>
              <option value="">{t('search.anyTag')}</option>
              {tag && !tags.some(([name]) => name === tag) && <option value={tag}>#{tag}</option>}
              {tags.map(([name, count]) => (
                <option key={name} value={name}>
                  #{name} ({count})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {result && (
        <div className="search-status" aria-live="polite">
          {empty ? t('search.recent') : result.total === 1 ? t('search.result1') : t('search.results', { count: result.total })}
          {result.total > hits.length && hits.length > 0 && <span className="muted"> · {t('search.showing', { shown: hits.length })}</span>}
          {result.warnings.length > 0 && <span className="search-warning"> · {t('search.unknown', { parts: result.warnings.join(', ') })}</span>}
        </div>
      )}

      {result && result.text === text && !empty && hits.length === 0 && (
        <EmptyState icon="search">
          {t('search.none')} {t('search.noneHint')}
        </EmptyState>
      )}

      <ul className="rows search-results" ref={list}>
        {hits.map(({ hit, item }, i) => {
          const when = item.due ? dueLabel(item.due, today, lang) : item.start ? dayLabel(item.start, lang, today) + (item.start.length > 10 ? ` ${timeLabel(item.start, lang)}` : '') : null;
          const parent = item.parentId ? s.get(item.parentId) : undefined;
          const closed = CLOSED_STATUSES.has(item.status ?? '');
          return (
            <Fragment key={item.id}>
              {hit.inside && (i === 0 || !hits[i - 1].hit.inside) && <li className="search-divider">{t('search.inside')}</li>}
              <li
                className={`row search-hit${i === index ? ' selected' : ''}`}
                aria-selected={i === index}
                onMouseEnter={canHover ? () => setIndex(i) : undefined}
                onClick={() => open(i)}
              >
                <Icon name={TYPE_ICON[item.type]} className="row-icon" />
                <div className="row-main">
                  <div className={`row-title${closed ? ' done' : ''}`}>
                    <Marked segments={highlightTerms(itemLabel(item, lang), words, hit.inside)} />
                  </div>
                  <div className="row-meta">
                    <span>{typeName(item.type)}</span>
                    {when && (
                      <>
                        <span className="dot">·</span>
                        <span>{when}</span>
                      </>
                    )}
                    {parent && (
                      <>
                        <span className="dot">·</span>
                        <span>{parent.title}</span>
                      </>
                    )}
                    {item.tags.length > 0 && (
                      <>
                        <span className="dot">·</span>
                        <span>{item.tags.map((tg) => `#${tg}`).join(' ')}</span>
                      </>
                    )}
                  </div>
                  {hit.snippet && (
                    <div className="search-snippet">
                      <Marked segments={snippetSegments(hit.snippet)} />
                    </div>
                  )}
                </div>
              </li>
            </Fragment>
          );
        })}
      </ul>

      {result && result.total > hits.length && hits.length >= limit && limit < 200 && (
        <button className="button ghost" onClick={() => setLimit((l) => Math.min(200, l + PAGE))}>
          {t('search.more')}
        </button>
      )}

      <details className="search-help" open={empty}>
        <summary>{t('search.syntax')}</summary>
        <table className="shortcuts">
          <tbody>
            {HELP.map(([example, label]) => (
              <tr key={example}>
                <td>
                  <button className="link-button" onClick={() => edit(example)}>
                    <code>{example}</code>
                  </button>
                </td>
                <td>{t(label)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">{t('search.help.lang')}</p>
        <p className="muted">{t('search.help.compound')}</p>
        <p className="muted help">
          <Kbd>/</Kbd> {t('shortcuts.search')} · <Kbd>Ctrl</Kbd>+<Kbd>K</Kbd> {t('shortcuts.palette')}
        </p>
      </details>
    </div>
  );
}
