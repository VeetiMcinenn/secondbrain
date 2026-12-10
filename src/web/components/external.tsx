// Events from read-only calendar subscriptions, shown in the calendar and on
// the Today page next to your own items. They are fetched from the server
// for the visible range; clicking one opens a small details dialog that can
// copy it into your own calendar.
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type { Item } from '../../core/types.ts';
import { api } from '../app/api.ts';
import { useI18n, type I18n, type MessageKey } from '../app/i18n.ts';
import { itemPath, navigate } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import type { CalEntry } from '../lib/calendar.ts';
import { COLOR_NAMES, PALETTE } from '../lib/colors.ts';
import { ago, dayLabel, timeLabel } from '../lib/format.ts';
import { Icon } from './Icon.tsx';
import { Modal } from './ui.tsx';

interface Occurrence {
  uid: string;
  calendar: string;
  calendarName: string;
  color: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  description: string | null;
  recurring: boolean;
}

// A tiny shared state: a counter that forces a refetch (after subscribing or
// refreshing) and the entry whose details are open.
let version = 0;
let open: CalEntry | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Ask every view to fetch subscription events again. */
export function reloadExternal(): void {
  version++;
  emit();
}

export function openExternal(entry: CalEntry): void {
  open = entry;
  emit();
}

function toItem(o: Occurrence): Item {
  return {
    id: `ext:${o.uid}`,
    type: 'event',
    title: o.title,
    body: o.description ?? '',
    status: null,
    priority: 0,
    due: null,
    start: o.start,
    end: o.end,
    rrule: null,
    exdates: [],
    reminders: [],
    inbox: false,
    tags: [],
    props: o.location ? { location: o.location } : {},
    parentId: null,
    createdAt: '',
    updatedAt: '',
    completedAt: null,
    deletedAt: null,
  } as Item;
}

function toEntry(o: Occurrence): CalEntry {
  return {
    uid: `ext|${o.uid}`,
    item: toItem(o),
    kind: 'event',
    start: o.start,
    end: o.end,
    allDay: o.allDay,
    key: o.start,
    recurring: o.recurring,
    ghost: false,
    done: false,
    external: { calendar: o.calendar, name: o.calendarName, color: o.color },
  };
}

/** Subscription events overlapping [from, to]; refreshed every ten minutes. */
export function useExternalEntries(from: string, to: string): CalEntry[] {
  const v = useSyncExternalStore(subscribe, () => version);
  const [entries, setEntries] = useState<CalEntry[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 10 * 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let alive = true;
    api<Occurrence[]>('GET', `/api/subscriptions/events?from=${from}&to=${to}`).then(
      (list) => alive && setEntries(list.map(toEntry)),
      () => alive && setEntries([]),
    );
    return () => {
      alive = false;
    };
  }, [from, to, v, tick]);
  return entries;
}

/** The details of a subscription event, with "Copy to my calendar". */
export function ExternalEventDialog() {
  const entry = useSyncExternalStore(subscribe, () => open);
  const s = useStore();
  const { t, lang } = useI18n();
  if (!entry?.external) return null;
  const close = () => {
    open = null;
    emit();
  };
  const { item } = entry;
  const location = typeof item.props.location === 'string' ? item.props.location : '';
  const when = entry.allDay
    ? `${dayLabel(entry.start, lang, s.today())}${entry.end > entry.start ? ` – ${dayLabel(entry.end, lang, s.today())}` : ''}`
    : `${dayLabel(entry.start, lang, s.today())} ${timeLabel(entry.start, lang)}–${timeLabel(entry.end, lang)}`;
  const copy = () => {
    const created = store.create({ type: 'event', title: item.title, start: entry.start, end: entry.end, body: item.body, props: location ? { location } : {} });
    close();
    toast(t('subs.copied'), { action: { label: t('item.edit'), run: () => navigate(itemPath(created.id)) } });
  };
  return (
    <Modal onClose={close} label={item.title}>
      <div className="modal-body external-event">
        <div className="muted small">
          <span className="course-dot" style={{ '--c': PALETTE[entry.external.color] ?? 'var(--muted)' } as CSSProperties} /> {entry.external.name} ·{' '}
          {t('subs.readOnly')}
        </div>
        <h2>{item.title}</h2>
        <p>
          <Icon name="clock" size={14} /> {when}
          {entry.recurring && (
            <>
              {' '}
              <Icon name="repeat" size={12} />
            </>
          )}
        </p>
        {location && (
          <p>
            <Icon name="pin" size={14} /> {location}
          </p>
        )}
        {item.body && <p className="external-description">{item.body}</p>}
        <div className="dialog-actions">
          <button className="button ghost" onClick={close}>
            {t('common.close')}
          </button>
          <button className="button" onClick={copy}>
            <Icon name="plus" size={14} /> {t('subs.copy')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

interface SubscriptionInfo {
  id: string;
  name: string;
  color: string;
  enabled: boolean;
  address: string;
  status: { ok: boolean; error: string | null; events: number; fetchedAt: string | null };
}
const ERROR_KEYS: Record<string, MessageKey> = {
  missing: 'subs.err.missing',
  invalid: 'subs.err.invalid',
  scheme: 'subs.err.scheme',
  duplicate: 'subs.err.duplicate',
  unreachable: 'subs.err.unreachable',
  timeout: 'subs.err.timeout',
  'not-ics': 'subs.err.notIcs',
  'too-large': 'subs.err.tooLarge',
  'redirect-blocked': 'subs.err.redirectBlocked',
  'too-many-redirects': 'subs.err.tooManyRedirects',
};

/** A subscription error code from the server in the interface language (older servers sent English text: shown as is). */
export function subscriptionError(t: I18n['t'], error: string): string {
  const http = /^http:(\d+)$/.exec(error);
  if (http) return t('subs.err.http', { status: http[1] });
  const key = ERROR_KEYS[error];
  return key ? t(key) : error;
}

/** Settings → Calendar subscriptions. */
export function SubscriptionsPanel() {
  const { t, lang } = useI18n();
  const s = useStore();
  const [list, setList] = useState<SubscriptionInfo[] | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [color, setColor] = useState('teal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<SubscriptionInfo[]>('GET', '/api/subscriptions').then(setList, () => setList([]));
  }, []);

  const run = async (fn: () => Promise<SubscriptionInfo[]>) => {
    setBusy(true);
    setError(null);
    try {
      setList(await fn());
      reloadExternal();
    } catch (err) {
      setError(subscriptionError(t, (err as Error).message));
    } finally {
      setBusy(false);
    }
  };
  const add = () =>
    run(async () => {
      const result = await api<SubscriptionInfo[]>('POST', '/api/subscriptions', { name, url, color });
      setName('');
      setUrl('');
      return result;
    });
  const fetched = (iso: string) => ago(iso, Date.now(), lang, s.today(), s.tz);

  return (
    <section className="panel subscriptions">
      <h3>{t('subs.title')}</h3>
      <p className="muted">{t('subs.help')}</p>
      <ul className="rows compact">
        {(list ?? []).map((sub) => (
          <li key={sub.id} className={`row${sub.enabled ? '' : ' closed'}`}>
            <input
              type="checkbox"
              checked={sub.enabled}
              aria-label={t('subs.show')}
              title={t('subs.show')}
              onChange={(e) => void run(() => api('PATCH', `/api/subscriptions/${sub.id}`, { enabled: e.target.checked }))}
            />
            <span className="course-dot" style={{ '--c': PALETTE[sub.color] ?? 'var(--muted)' } as CSSProperties} aria-hidden="true" />
            <div className="row-main">
              <div className="row-title">{sub.name}</div>
              <div className="row-meta">
                <span>{sub.address}</span>
                <span className="dot">·</span>
                {sub.status.ok || sub.status.fetchedAt ? (
                  <span>
                    {t('subs.events', { n: sub.status.events })}
                    {sub.status.fetchedAt ? ` · ${t('subs.fetched', { when: fetched(sub.status.fetchedAt) })}` : ''}
                  </span>
                ) : null}
                {sub.status.error && <span className="warn-text"> {t('subs.error', { error: subscriptionError(t, sub.status.error) })}</span>}
              </div>
            </div>
            <button className="icon-button small" aria-label={t('common.remove')} title={t('common.remove')} onClick={() => void run(() => api('DELETE', `/api/subscriptions/${sub.id}`))}>
              <Icon name="trash" size={14} />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="subscription-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (url.trim()) void add();
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('subs.name')} aria-label={t('subs.name')} />
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t('subs.url')} aria-label={t('subs.url')} type="url" inputMode="url" />
        <div className="swatches" role="radiogroup" aria-label={t('subs.color')}>
          {COLOR_NAMES.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              aria-label={t(`color.${c}` as Parameters<typeof t>[0])}
              title={t(`color.${c}` as Parameters<typeof t>[0])}
              className={`swatch${color === c ? ' active' : ''}`}
              style={{ '--c': PALETTE[c] } as CSSProperties}
              onClick={() => setColor(c)}
            />
          ))}
        </div>
        <button className="button" disabled={busy || !url.trim()}>
          {busy ? t('subs.busy') : t('subs.add')}
        </button>
      </form>
      {error && <p className="warn-text">{error}</p>}
      {list && list.length > 0 && (
        <button className="button ghost small" disabled={busy} onClick={() => void run(() => api('POST', '/api/subscriptions/refresh'))}>
          <Icon name="repeat" size={13} /> {t('subs.refresh')}
        </button>
      )}
    </section>
  );
}
