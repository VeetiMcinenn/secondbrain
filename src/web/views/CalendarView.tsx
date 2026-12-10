// Calendar: day, week, month and agenda views of events and tasks together.
// Drag an entry to reschedule it, drag a task from the side list onto the
// grid to reserve time for it, drag the bottom edge to change the length.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { addDays, addMinutesLocal, addMonths, isDate, isoWeek, minutesBetween, msToLocal, startOfWeek } from '../../core/time.ts';
import type { Item } from '../../core/types.ts';
import { useNow } from '../app/hooks.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { isPlainKey, moveSelection, useKeydown } from '../app/keys.ts';
import { itemPath, navigate, type Route } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { DateInput } from '../components/DateInput.tsx';
import { PlaceInput, placeProps, type PlaceValue } from '../components/place.tsx';
import { Icon } from '../components/Icon.tsx';
import { DueChip, PriorityFlag, TaskCheckbox, useComplete } from '../components/tasks.tsx';
import { canHover, EmptyState, Modal } from '../components/ui.tsx';
import { openExternal, useExternalEntries } from '../components/external.tsx';
import { PALETTE } from '../lib/colors.ts';
import {
  calendarEntries,
  compareEntries,
  coversDay,
  hhmm,
  layoutDay,
  minutesOfDay,
  moveEntry,
  resizeEntry,
  scheduleTask,
  snap,
  tasksToSchedule,
  viewDays,
  type CalEntry,
  type Change,
  type DropTarget,
  type Placed,
  type Scope,
} from '../lib/calendar.ts';
import { dayLabel, longDate, monthYear, numericDate, relativeDay, timeLabel, weekdayName, weekdayNames, weekLabel, type Lang } from '../lib/format.ts';

type View = 'day' | 'week' | 'month' | 'agenda';
const VIEWS: View[] = ['day', 'week', 'month', 'agenda'];
const VIEW_KEYS: Record<string, View> = { d: 'day', w: 'week', m: 'month', a: 'agenda' };
const HOUR = 48; // pixels per hour on the time grid
const PX = HOUR / 60;
const AGENDA_DAYS = 30;
const MONTH_LIMIT = 4;
const LAST_VIEW = 'sb.calendar.view';
const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 0];

export { PALETTE } from '../lib/colors.ts';

/** What is being dragged (dataTransfer cannot be read during dragover). */
let drag: { entry?: CalEntry; task?: Item; grab: number; length: number } | null = null;

function colorOf(entry: CalEntry): string {
  if (entry.external) return PALETTE[entry.external.color] ?? 'var(--muted)';
  const own = entry.item.props.color;
  const inherited = store.get(entry.item.parentId)?.props.color;
  const name = typeof own === 'string' ? own : typeof inherited === 'string' ? inherited : '';
  if (PALETTE[name]) return PALETTE[name];
  if (entry.kind === 'deadline') return 'var(--warn)';
  return entry.kind === 'event' ? 'var(--accent)' : 'var(--muted)';
}

const entryLength = (entry: CalEntry): number => (entry.allDay ? 60 : Math.max(15, minutesBetween(entry.start, entry.end, store.tz)));
const isTaskEntry = (entry: CalEntry): boolean => (entry.kind === 'due' || entry.kind === 'block') && !entry.ghost;

/** Open an entry: your own items get their page, subscription events a details dialog. */
function openEntry(entry: CalEntry): void {
  if (entry.external) openExternal(entry);
  else navigate(itemPath(entry.item.id));
}

/** Enter or Space on a focused entry opens it (not on the task checkbox inside it). */
function openOnKey(entry: CalEntry) {
  return (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    openEntry(entry);
  };
}

/** What a screen reader says for an entry: title, day and time, calendar. */
function entryLabel(entry: CalEntry, lang: Lang, allDay: string, repeatsLater: string): string {
  const day = dayLabel(entry.start.slice(0, 10), lang, store.today());
  const time = entry.allDay
    ? allDay
    : entry.kind === 'due'
      ? timeLabel(entry.start, lang)
      : `${timeLabel(entry.start, lang)}–${timeLabel(entry.end, lang)}`;
  return [entry.item.title, `${day} ${time}`, entry.external?.name, entry.ghost ? repeatsLater : ''].filter(Boolean).join(', ');
}

/** Your own entries plus the events of calendar subscriptions, in order. */
export function useCalendarEntries(from: string, to: string): CalEntry[] {
  const s = useStore();
  const external = useExternalEntries(from, to);
  return useMemo(
    () => (external.length ? [...calendarEntries(s.items.values(), from, to, s.tz), ...external].sort(compareEntries) : calendarEntries(s.items.values(), from, to, s.tz)),
    [s.version, from, to, external],
  );
}

export function CalendarView({ route }: { route: Route }) {
  const s = useStore();
  const { t, lang } = useI18n();
  const today = s.today();
  const stored = localStorage.getItem(LAST_VIEW) as View | null;
  const fallback: View = matchMedia('(max-width: 760px)').matches ? 'agenda' : 'week'; // a week's columns do not fit a phone
  const view: View = VIEWS.includes(route.parts[1] as View) ? (route.parts[1] as View) : stored && VIEWS.includes(stored) ? stored : fallback;
  const date = route.parts[2] && isDate(route.parts[2]) ? route.parts[2] : today;
  const [creating, setCreating] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ run: (scope: Scope) => void } | null>(null);

  useEffect(() => localStorage.setItem(LAST_VIEW, view), [view]);

  const go = (v: View, d: string) => navigate(`/calendar/${v}/${d}`, true);
  const step = (dir: number) => go(view, view === 'day' ? addDays(date, dir) : view === 'month' ? addMonths(date, dir) : addDays(date, 7 * dir));

  const days = view === 'agenda' ? [] : viewDays(view, date, startOfWeek);
  const from = view === 'agenda' ? date : days[0];
  const to = view === 'agenda' ? addDays(date, AGENDA_DAYS - 1) : days[days.length - 1];
  const entries = useCalendarEntries(from, to);

  /** Apply a change; for a repeating event, ask first whether it is for one occurrence or all. */
  const apply = (entry: CalEntry, make: (scope: Scope) => Change | null) => {
    if (!make('all')) return;
    const run = (scope: Scope) => {
      const change = make(scope);
      if (!change) return;
      if (change.create) store.create(change.create);
      store.update(entry.item.id, change.patch);
    };
    if (entry.kind === 'event' && entry.recurring) setAsking({ run });
    else run('all');
  };

  const drop = (target: DropTarget) => {
    const current = drag;
    drag = null;
    if (current?.task) store.update(current.task.id, scheduleTask(current.task, target, s.tz));
    else if (current?.entry) {
      const entry = current.entry;
      apply(entry, (scope) => moveEntry(entry, target, s.tz, scope));
    }
  };
  const resize = (entry: CalEntry, day: string, minutes: number) => apply(entry, (scope) => resizeEntry(entry, day, minutes, s.tz, scope));

  const defaultStart = (): string => {
    const day = view === 'week' ? (days.includes(today) ? today : days[0]) : view === 'agenda' ? today : date;
    if (day !== today) return `${day}T09:00`;
    const hour = Math.min(22, Math.max(8, Number(msToLocal(Date.now(), s.tz).slice(11, 13)) + 1));
    return `${day}T${String(hour).padStart(2, '0')}:00`;
  };

  useKeydown((e) => {
    if (creating || asking || !isPlainKey(e)) return;
    if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 't') go(view, today);
    else if (VIEW_KEYS[e.key]) go(VIEW_KEYS[e.key], date);
    else if (e.key === 'e') setCreating(defaultStart());
    else return;
    e.preventDefault();
  });

  const title = view === 'day' ? longDate(date, lang) : view === 'agenda' ? t('calendar.agenda') : monthYear(view === 'week' ? addDays(days[0], 3) : date, lang);
  const subtitle =
    view === 'week'
      ? `${weekLabel(days[0], lang)} · ${numericDate(days[0], days[6])}–${numericDate(days[6])}`
      : view === 'day'
        ? weekLabel(date, lang)
        : view === 'agenda'
          ? `${numericDate(from, to)}–${numericDate(to)}`
          : '';

  return (
    <div className="view wide cal-view">
      <header className="view-header cal-header">
        <h1>{title}</h1>
        {subtitle && <span className="subtitle">{subtitle}</span>}
        <span className="spacer" />
        <div className="cal-nav">
          <button className="icon-button" onClick={() => step(-1)} aria-label={t('calendar.prev')} title={`${t('calendar.prev')} (←)`}>
            <Icon name="left" />
          </button>
          <button className="button ghost" onClick={() => go(view, today)} title="T">
            {t('calendar.today')}
          </button>
          <button className="icon-button" onClick={() => step(1)} aria-label={t('calendar.next')} title={`${t('calendar.next')} (→)`}>
            <Icon name="right" />
          </button>
        </div>
        <div className="segmented" role="tablist" aria-label={t('nav.calendar')}>
          {VIEWS.map((v) => (
            <a key={v} role="tab" aria-selected={v === view} className={v === view ? 'active' : ''} href={`#/calendar/${v}/${date}`} title={v[0].toUpperCase()}>
              {t(`calendar.${v}` as MessageKey)}
            </a>
          ))}
        </div>
        <button className="button" onClick={() => setCreating(defaultStart())} title="E">
          <Icon name="plus" size={15} /> {t('calendar.newEvent')}
        </button>
      </header>

      {view === 'month' ? (
        <MonthGrid days={days} month={date.slice(0, 7)} entries={entries} today={today} onDrop={drop} onNew={(d) => setCreating(`${d}T09:00`)} />
      ) : view === 'agenda' ? (
        <Agenda from={from} entries={entries} today={today} />
      ) : (
        <div className="cal-split">
          <TimeGrid days={days} entries={entries} today={today} onDrop={drop} onResize={resize} onNew={setCreating} />
          <TaskTray from={from} to={to} />
        </div>
      )}
      <p className="help calendar-keys">{t('calendar.keys')}</p>
      {creating && <NewEventDialog start={creating} onClose={() => setCreating(null)} />}
      {asking && (
        <ScopeDialog
          onPick={(scope) => {
            asking.run(scope);
            setAsking(null);
          }}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
}

// ── Day and week: the time grid ─────────────────────────────────────

function TimeGrid({
  days,
  entries,
  today,
  onDrop,
  onResize,
  onNew,
}: {
  days: string[];
  entries: CalEntry[];
  today: string;
  onDrop: (target: DropTarget) => void;
  onResize: (entry: CalEntry, date: string, minutes: number) => void;
  onNew: (start: string) => void;
}) {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow(60_000);
  const scroller = useRef<HTMLDivElement>(null);
  const nowMinutes = minutesOfDay(msToLocal(now, s.tz));
  const showsToday = days.includes(today);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = (showsToday ? Math.max(0, nowMinutes - 90) : 7 * 60) * PX;
  }, [days[0], days.length]);

  return (
    <div className="cal-grid" style={{ '--days': days.length } as CSSProperties}>
      <div className="cal-row cal-head">
        <div className="cal-gutter">{weekLabel(days[0], lang, true)}</div>
        {days.map((d) => (
          <a key={d} href={`#/calendar/day/${d}`} className={`cal-dayhead${d === today ? ' today' : ''}`}>
            {weekdayName(d, lang)} <b>{numericDate(d, today)}</b>
          </a>
        ))}
      </div>
      <div className="cal-row cal-allday">
        <div className="cal-gutter">{t('calendar.allDay')}</div>
        {days.map((d) => (
          <DropDay key={d} date={d} className="cal-allday-cell" onDrop={onDrop}>
            {entries
              .filter((e) => e.allDay && coversDay(e, d))
              .map((e) => (
                <Chip key={e.uid} entry={e} />
              ))}
          </DropDay>
        ))}
      </div>
      <div className="cal-scroll" ref={scroller}>
        <div className="cal-row cal-body" style={{ height: 24 * HOUR }}>
          <div className="cal-gutter cal-hours">
            {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
              <span key={h} style={{ top: h * HOUR }}>
                {timeLabel(hhmm(h * 60), lang)}
              </span>
            ))}
          </div>
          {days.map((d) => (
            <DayColumn
              key={d}
              date={d}
              placed={layoutDay(entries, d)}
              nowMinutes={d === today ? nowMinutes : null}
              onDrop={onDrop}
              onResize={onResize}
              onNew={onNew}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function DayColumn({
  date,
  placed,
  nowMinutes,
  onDrop,
  onResize,
  onNew,
}: {
  date: string;
  placed: Placed[];
  nowMinutes: number | null;
  onDrop: (target: DropTarget) => void;
  onResize: (entry: CalEntry, date: string, minutes: number) => void;
  onNew: (start: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{ top: number; length: number } | null>(null);
  const minutesAt = (clientY: number): number => (clientY - (ref.current?.getBoundingClientRect().top ?? 0)) / PX;
  const dropMinutes = (clientY: number): number => snap(minutesAt(clientY) - (drag?.grab ?? 0));
  return (
    <div
      ref={ref}
      className="cal-col"
      onDragOver={(e) => {
        if (!drag) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const top = dropMinutes(e.clientY);
        if (preview?.top !== top) setPreview({ top, length: drag.length });
      }}
      onDragLeave={(e) => {
        if (!ref.current?.contains(e.relatedTarget as Node)) setPreview(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        const minutes = dropMinutes(e.clientY);
        setPreview(null);
        onDrop({ date, minutes });
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onNew(`${date}T${hhmm(snap(minutesAt(e.clientY) - 15, 30))}`);
      }}
    >
      {placed.map((p) => (
        <Block key={p.entry.uid} placed={p} date={date} column={ref} onResize={onResize} />
      ))}
      {preview && <div className="cal-preview" style={{ top: preview.top * PX, height: Math.max(15, preview.length) * PX }} />}
      {nowMinutes !== null && <div className="cal-now" style={{ top: nowMinutes * PX }} />}
    </div>
  );
}

function Block({
  placed,
  date,
  column,
  onResize,
}: {
  placed: Placed;
  date: string;
  column: RefObject<HTMLDivElement | null>;
  onResize: (entry: CalEntry, date: string, minutes: number) => void;
}) {
  const { t, lang } = useI18n();
  const { entry } = placed;
  const [bottom, setBottom] = useState<number | null>(null);
  const end = bottom ?? placed.bottom;
  const height = Math.max(18, (end - placed.top) * PX - 2);
  const location = typeof entry.item.props.location === 'string' ? entry.item.props.location : '';
  const resizable = !entry.ghost && !entry.external && (entry.kind === 'event' || entry.kind === 'block') && entry.end.slice(0, 10) === date;
  const endLabel = bottom !== null ? hhmm(bottom) : entry.end;

  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const col = column.current;
    if (!col) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture is a nicety; the window listeners below do the work */
    }
    let value = placed.bottom;
    setBottom(value);
    const move = (ev: PointerEvent) => {
      value = Math.max(placed.top + 15, snap((ev.clientY - col.getBoundingClientRect().top) / PX));
      setBottom(value);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setBottom(null);
      if (value !== placed.bottom) onResize(entry, date, value);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <div
      className={`cal-block kind-${entry.kind}${entry.done ? ' done' : ''}${entry.ghost ? ' ghost' : ''}${entry.external ? ' external' : ''}${height < 36 ? ' short' : ''}`}
      style={
        {
          top: placed.top * PX,
          height,
          left: `calc(${(placed.col * 100) / placed.cols}% + 1px)`,
          width: `calc(${100 / placed.cols}% - 3px)`,
          '--c': colorOf(entry),
        } as CSSProperties
      }
      draggable={!entry.ghost && !entry.external && bottom === null}
      onDragStart={(e) => {
        drag = { entry, grab: (e.clientY - e.currentTarget.getBoundingClientRect().top) / PX, length: placed.bottom - placed.top };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', entry.item.title);
      }}
      onDragEnd={() => (drag = null)}
      onClick={(e) => {
        e.stopPropagation();
        openEntry(entry);
      }}
      tabIndex={0}
      role="button"
      aria-label={entryLabel(entry, lang, t('calendar.allDay'), t('calendar.repeatsLater'))}
      onKeyDown={openOnKey(entry)}
      title={entry.ghost ? t('calendar.repeatsLater') : `${entry.item.title}${location ? ` · ${location}` : ''}${entry.external ? ` · ${entry.external.name}` : ''}`}
    >
      <div className="cal-block-line">
        {isTaskEntry(entry) && <TaskCheckbox task={entry.item} />}
        <span className="cal-title">{entry.item.title}</span>
        {entry.recurring && <Icon name="repeat" size={11} />}
      </div>
      <div className="cal-meta">
        {timeLabel(entry.start, lang)}
        {entry.kind !== 'due' && `–${timeLabel(endLabel, lang)}`}
        {location && ` · ${location}`}
      </div>
      {resizable && <div className="cal-resize" onPointerDown={startResize} />}
    </div>
  );
}

/** A compact entry: the all-day row and month cells. */
function Chip({ entry }: { entry: CalEntry }) {
  const { t, lang } = useI18n();
  return (
    <div
      className={`cal-chip kind-${entry.kind}${entry.done ? ' done' : ''}${entry.ghost ? ' ghost' : ''}${entry.allDay ? ' all-day' : ''}${entry.external ? ' external' : ''}`}
      style={{ '--c': colorOf(entry) } as CSSProperties}
      draggable={!entry.ghost && !entry.external}
      onDragStart={(e) => {
        drag = { entry, grab: 0, length: entryLength(entry) };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', entry.item.title);
      }}
      onDragEnd={() => (drag = null)}
      onClick={(e) => {
        e.stopPropagation();
        openEntry(entry);
      }}
      tabIndex={0}
      role="button"
      aria-label={entryLabel(entry, lang, t('calendar.allDay'), t('calendar.repeatsLater'))}
      onKeyDown={openOnKey(entry)}
      title={entry.ghost ? t('calendar.repeatsLater') : `${entry.item.title}${entry.external ? ` · ${entry.external.name}` : ''}`}
    >
      {isTaskEntry(entry) && <TaskCheckbox task={entry.item} />}
      {entry.kind === 'deadline' && <Icon name="flag" size={12} />}
      {!entry.allDay && <span className="cal-time">{timeLabel(entry.start, lang)}</span>}
      <span className="cal-title">{entry.item.title}</span>
      {entry.recurring && <Icon name="repeat" size={11} />}
    </div>
  );
}

/** A day that accepts drops: the all-day row and month cells. */
function DropDay({
  date,
  keepTime = false,
  className,
  children,
  onDrop,
  onDoubleClick,
}: {
  date: string;
  keepTime?: boolean;
  className: string;
  children: ReactNode;
  onDrop: (target: DropTarget) => void;
  onDoubleClick?: () => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`${className}${over ? ' drop-over' : ''}`}
      onDragOver={(e) => {
        if (!drag) return;
        e.preventDefault();
        if (!over) setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onDrop({ date, minutes: null, keepTime });
      }}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) onDoubleClick?.();
      }}
    >
      {children}
    </div>
  );
}

/** Open tasks to drag onto the grid (time blocking). */
function TaskTray({ from, to }: { from: string; to: string }) {
  const s = useStore();
  const { t } = useI18n();
  const tasks = useMemo(() => tasksToSchedule(s.items.values(), from, to), [s.version, from, to]);
  return (
    <aside className="cal-tray" aria-label={t('calendar.tray')}>
      <h3>{t('calendar.tray')}</h3>
      <p className="muted small">{t('calendar.trayHelp')}</p>
      {tasks.length === 0 && <p className="muted small">{t('calendar.trayEmpty')}</p>}
      <ul>
        {tasks.map((task) => (
          <li
            key={task.id}
            className="tray-task"
            draggable
            onDragStart={(e) => {
              const length = task.start && task.end && task.start.length > 10 ? minutesBetween(task.start, task.end, s.tz) : 60;
              drag = { task, grab: 0, length };
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', task.title);
            }}
            onDragEnd={() => (drag = null)}
            onClick={() => navigate(itemPath(task.id))}
          >
            <span className="tray-title">{task.title}</span>
            <span className="row-meta">
              <DueChip task={task} />
              <PriorityFlag priority={task.priority} />
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}

// ── Month ───────────────────────────────────────────────────────────

function MonthGrid({
  days,
  month,
  entries,
  today,
  onDrop,
  onNew,
}: {
  days: string[];
  month: string;
  entries: CalEntry[];
  today: string;
  onDrop: (target: DropTarget) => void;
  onNew: (date: string) => void;
}) {
  const { t, lang } = useI18n();
  const weeks: string[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return (
    <div className="cal-month">
      <div className="cal-month-row cal-month-head">
        <span className="cal-wk" />
        {weekdayNames(lang).map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]} className="cal-month-row">
          <a className="cal-wk" href={`#/calendar/week/${week[0]}`} title={weekLabel(week[0], lang)}>
            {isoWeek(week[0]).week}
          </a>
          {week.map((d) => {
            const list = entries.filter((e) => coversDay(e, d));
            return (
              <DropDay
                key={d}
                date={d}
                keepTime
                onDrop={onDrop}
                onDoubleClick={() => onNew(d)}
                className={`cal-cell${d.slice(0, 7) !== month ? ' other' : ''}${d === today ? ' today' : ''}`}
              >
                <a className="cal-daynum" href={`#/calendar/day/${d}`}>
                  {Number(d.slice(8, 10))}
                </a>
                {list.slice(0, MONTH_LIMIT).map((e) => (
                  <Chip key={e.uid} entry={e} />
                ))}
                {list.length > MONTH_LIMIT && (
                  <a className="cal-more" href={`#/calendar/day/${d}`}>
                    {t('calendar.more', { n: list.length - MONTH_LIMIT })}
                  </a>
                )}
              </DropDay>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ── Agenda ──────────────────────────────────────────────────────────

function Agenda({ from, entries, today }: { from: string; entries: CalEntry[]; today: string }) {
  const { t, lang } = useI18n();
  const complete = useComplete();
  const [index, setIndex] = useState(0);
  const groups = Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(from, i))
    .map((date) => ({ date, list: entries.filter((e) => coversDay(e, date)) }))
    .filter((g) => g.list.length > 0);
  const flat = groups.flatMap((g) => g.list.map((entry) => ({ entry, date: g.date })));
  const selected = flat[Math.min(index, flat.length - 1)];

  useKeydown((e) => {
    if (!isPlainKey(e)) return;
    const next = moveSelection(e, index, flat.length);
    if (next !== null) {
      e.preventDefault();
      setIndex(next);
    } else if (selected && e.key === 'Enter') {
      e.preventDefault();
      openEntry(selected.entry);
    } else if (selected && e.key === 'x' && isTaskEntry(selected.entry)) {
      e.preventDefault();
      complete(selected.entry.item);
    }
  });

  if (groups.length === 0) return <EmptyState icon="calendar">{t('calendar.empty', { n: AGENDA_DAYS })}</EmptyState>;
  return (
    <div className="agenda">
      {groups.map((g) => {
        const rel = relativeDay(g.date, today, lang);
        const label = dayLabel(g.date, lang, today);
        return (
          <section key={g.date} className={`agenda-day${g.date === today ? ' today' : ''}`}>
            <h3>
              <a href={`#/calendar/day/${g.date}`}>{rel === label ? label : `${rel} · ${label}`}</a>
            </h3>
            <ul className="rows compact">
              {g.list.map((entry) => (
                <AgendaRow
                  key={entry.uid + g.date}
                  entry={entry}
                  date={g.date}
                  selected={selected?.entry === entry && selected.date === g.date}
                  onSelect={() => setIndex(flat.findIndex((f) => f.entry === entry && f.date === g.date))}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function entryTime(entry: CalEntry, date: string, lang: Lang, allDayText: string): string {
  if (entry.allDay) return allDayText;
  if (entry.kind === 'due') return timeLabel(entry.start, lang);
  const start = entry.start.slice(0, 10) === date ? timeLabel(entry.start, lang) : '';
  const end = entry.end.slice(0, 10) === date ? timeLabel(entry.end, lang) : '';
  return `${start}–${end}`;
}

export function AgendaRow({
  entry,
  date,
  selected = false,
  past = false,
  now = false,
  extra,
  onSelect,
}: {
  entry: CalEntry;
  date: string;
  selected?: boolean;
  past?: boolean;
  /** Going on right now (the Today timeline). */
  now?: boolean;
  /** One more line under the title (the timeline's clash warning). */
  extra?: React.ReactNode;
  onSelect?: () => void;
}) {
  const s = useStore();
  const { t, lang } = useI18n();
  const parent = s.get(entry.item.parentId);
  const location = typeof entry.item.props.location === 'string' ? entry.item.props.location : '';
  return (
    <li
      className={`row agenda-row kind-${entry.kind}${selected ? ' selected' : ''}${entry.done ? ' closed' : ''}${entry.ghost ? ' ghost' : ''}${past ? ' past' : ''}${now ? ' now' : ''}`}
      style={{ '--c': colorOf(entry) } as CSSProperties}
      aria-selected={selected}
      onMouseEnter={canHover ? onSelect : undefined}
      onFocus={(e) => {
        if (e.target === e.currentTarget) onSelect?.();
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button, a')) return;
        openEntry(entry);
      }}
      tabIndex={0}
      aria-label={entryLabel(entry, lang, t('calendar.allDay'), t('calendar.repeatsLater'))}
      onKeyDown={openOnKey(entry)}
      ref={(el) => {
        if (selected) el?.scrollIntoView({ block: 'nearest' });
      }}
    >
      <span className="agenda-time">{entryTime(entry, date, lang, t('calendar.allDay'))}</span>
      <span className="agenda-bar" aria-hidden="true" />
      {isTaskEntry(entry) && <TaskCheckbox task={entry.item} />}
      <div className="row-main">
        <div className="row-title">
          {entry.kind === 'deadline' && <Icon name="flag" size={13} />} {entry.item.title} {entry.recurring && <Icon name="repeat" size={12} />}
        </div>
        {(location || parent || entry.external) && (
          <div className="row-meta">
            {entry.external && <span className="external-name">{entry.external.name}</span>}
            {location && (
              <span>
                <Icon name="pin" size={12} /> {location}
              </span>
            )}
            {parent && (
              <a className="parent-chip" href={`#${itemPath(parent.id)}`}>
                {parent.title}
              </a>
            )}
          </div>
        )}
        {extra && <div className="row-meta">{extra}</div>}
      </div>
    </li>
  );
}

// ── Dialogs ─────────────────────────────────────────────────────────

function durationLabel(minutes: number, lang: Lang, allDay: string): string {
  if (minutes === 0) return allDay;
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return lang === 'fi' ? `${String(hours).replace('.', ',')} t` : `${hours} h`;
}

function NewEventDialog({ start, onClose }: { start: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState(start);
  const [whenValid, setWhenValid] = useState(true);
  const [minutes, setMinutes] = useState(start.length > 10 ? 60 : 0);
  const [place, setPlace] = useState<PlaceValue>({ location: '', geo: null });
  const create = () => {
    const name = title.trim();
    if (!name || !whenValid) return;
    const props = placeProps(place);
    const item =
      minutes === 0
        ? store.create({ type: 'event', title: name, start: when.slice(0, 10), end: when.slice(0, 10), props })
        : (() => {
            const from = when.length > 10 ? when : `${when}T09:00`;
            return store.create({ type: 'event', title: name, start: from, end: addMinutesLocal(from, minutes, store.tz), props });
          })();
    onClose();
    return item;
  };
  return (
    <Modal onClose={onClose} label={t('calendar.newEvent')} top>
      <div className="picker new-event">
        <div className="picker-title">{t('calendar.newEvent')}</div>
        <input
          className="big-input"
          autoFocus
          value={title}
          placeholder={t('calendar.eventTitle')}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              create();
            }
          }}
        />
        <label className="new-event-place">
          <span className="muted small">{t('item.props.location')}</span>
          <PlaceInput value={place} onChange={(v) => setPlace(v)} onEnter={create} />
        </label>
        <div className="new-event-fields">
          <label>
            <span className="muted small">{t('event.when')}</span>
            <DateInput value={when} allowTime={minutes !== 0} onChange={(v) => v && setWhen(v)} onValidity={setWhenValid} />
          </label>
          <label>
            <span className="muted small">{t('calendar.duration')}</span>
            <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {DURATIONS.map((m) => (
                <option key={m} value={m}>
                  {durationLabel(m, lang, t('calendar.allDay'))}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="dialog-actions">
          <button className="button ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="button primary" onClick={create} disabled={!title.trim() || !whenValid}>
            {t('calendar.create')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ScopeDialog({ onPick, onClose }: { onPick: (scope: Scope) => void; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal onClose={onClose} label={t('calendar.scopeTitle')} top>
      <div className="picker scope-dialog">
        <div className="picker-title">
          <Icon name="repeat" size={15} /> {t('calendar.scopeTitle')}
        </div>
        <div className="dialog-actions column">
          <button className="button" autoFocus onClick={() => onPick('one')}>
            {t('calendar.scopeOne')}
          </button>
          <button className="button ghost" onClick={() => onPick('all')}>
            {t('calendar.scopeAll')}
          </button>
          <button className="button ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
