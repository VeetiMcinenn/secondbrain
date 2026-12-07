// The daily note: each day's journal entry, with that day's agenda and tasks
// pulled in live above what you write. The agenda and tasks are views of
// your calendar and task list, not copies, so they never go stale; the
// note's markdown file contains only what you write.
import { useEffect, useMemo } from 'react';
import { planForDay } from '../../core/tasks.ts';
import { msToLocal } from '../../core/time.ts';
import type { Item } from '../../core/types.ts';
import { useNow } from '../app/hooks.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { itemPath, navigate, type Route } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { Icon } from '../components/Icon.tsx';
import { QuickAddTask, TaskRow } from '../components/tasks.tsx';
import { calendarEntries } from '../lib/calendar.ts';
import { dayLabel } from '../lib/format.ts';
import { AgendaRow } from './CalendarView.tsx';

export function journalFor(date: string): Item | undefined {
  return store.list((i) => i.type === 'journal' && i.start === date)[0];
}

/** Open the daily note for a date, creating it if needed. */
export function openJournal(date: string, replace = false): void {
  const item = journalFor(date) ?? store.create({ type: 'journal', title: date, start: date });
  navigate(itemPath(item.id), replace);
}

/** #/journal (today) and #/journal/2026-12-07: open that day's note. */
export function JournalRoute({ route }: { route: Route }) {
  const s = useStore();
  const date = route.parts[1] && /^\d{4}-\d{2}-\d{2}$/.test(route.parts[1]) ? route.parts[1] : s.today();
  useEffect(() => {
    if (s.ready) openJournal(date, true);
  }, [date, s.ready]);
  return null;
}

/** Above the text of a journal entry: day navigation, the agenda and the tasks of that day. */
export function JournalDay({ item }: { item: Item }) {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow(60_000);
  const date = item.start ?? s.today();
  const today = s.today();
  const journals = useMemo(
    () => s.list((i) => i.type === 'journal' && !!i.start).sort((a, b) => (a.start! < b.start! ? -1 : 1)),
    [s.version],
  );
  const at = journals.findIndex((j) => j.id === item.id);
  const prev = at > 0 ? journals[at - 1] : undefined;
  const next = at >= 0 && at < journals.length - 1 ? journals[at + 1] : undefined;

  const agenda = useMemo(
    () => calendarEntries(s.items.values(), date, date, s.tz).filter((e) => e.kind !== 'due'),
    [s.version, date],
  );
  const plan = useMemo(
    () => planForDay(s.items.values(), date, 0, (iso) => msToLocal(iso, s.tz).slice(0, 10) === date),
    [s.version, date],
  );
  const nowLocal = msToLocal(now, s.tz);
  const isToday = date === today;
  const group = (key: MessageKey, tasks: Item[], className = '') =>
    tasks.length > 0 && (
      <div className="journal-group">
        <h4 className={className}>
          {t(key)} <span className="count">{tasks.length}</span>
        </h4>
        <ul className="rows compact">
          {tasks.map((task) => (
            <TaskRow key={task.id} task={task} />
          ))}
        </ul>
      </div>
    );

  return (
    <div className="journal-day">
      <nav className="journal-nav" aria-label={t('daily.title')}>
        <button className="button ghost small" disabled={!prev} onClick={() => prev && navigate(itemPath(prev.id))} title={prev ? dayLabel(prev.start!, lang, today) : undefined}>
          <Icon name="left" size={14} /> {t('daily.prev')}
        </button>
        {!isToday && (
          <button className="button ghost small" onClick={() => openJournal(today)}>
            {t('daily.today')}
          </button>
        )}
        <button className="button ghost small" disabled={!next} onClick={() => next && navigate(itemPath(next.id))} title={next ? dayLabel(next.start!, lang, today) : undefined}>
          {t('daily.next')} <Icon name="right" size={14} />
        </button>
        <span className="spacer" />
        <a className="muted small" href={`#/calendar/day/${date}`}>
          <Icon name="calendar" size={13} /> {t('nav.calendar')}
        </a>
      </nav>

      <section className="journal-section">
        <h3>
          <Icon name="calendar" size={14} /> {t('daily.agenda')}
        </h3>
        {agenda.length === 0 ? (
          <p className="muted small">{t('daily.nothing')}</p>
        ) : (
          <ul className="rows compact">
            {agenda.map((e) => (
              <AgendaRow key={e.uid} entry={e} date={date} past={!e.allDay && e.end <= nowLocal} />
            ))}
          </ul>
        )}
      </section>

      <section className="journal-section">
        <h3>
          <Icon name="task" size={14} /> {t('daily.tasks')}
        </h3>
        {isToday && group('tasks.overdue', plan.overdue, 'danger')}
        {group('daily.due', plan.dueToday)}
        {group('daily.scheduled', plan.scheduledToday)}
        {group('daily.done', plan.doneToday)}
        {date >= today && <QuickAddTask defaults={{ due: date }} placeholder={t('daily.addTask')} />}
        {date < today && plan.dueToday.length + plan.scheduledToday.length + plan.doneToday.length === 0 && (
          <p className="muted small">{t('daily.noTasks')}</p>
        )}
      </section>
    </div>
  );
}

/** On the Today page: today's note at a glance. */
export function DailyNoteCard() {
  const s = useStore();
  const { t, lang } = useI18n();
  const today = s.today();
  const note = journalFor(today);
  const preview = (note?.body ?? '').replace(/[#*_>`[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  return (
    <button className="card daily-card" onClick={() => openJournal(today)} title="G J">
      <Icon name="book" size={18} />
      <span className="card-title">{t('daily.card')}</span>
      <span className="muted daily-preview">{preview || t('daily.empty', { date: dayLabel(today, lang) })}</span>
    </button>
  );
}

/** The weekly review nudge on the Today page, when it has been a week. */
export function ReviewNudge() {
  const s = useStore();
  const { t } = useI18n();
  const today = s.today();
  const last = typeof s.settings.lastReview === 'string' ? s.settings.lastReview : null;
  const days = last ? Math.round((Date.parse(today) - Date.parse(last)) / 86_400_000) : null;
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  const due = days === null ? weekday === 0 || weekday >= 5 : days >= 7;
  if (!due) return null;
  return (
    <a className="card review-card" href="#/review" title="G R">
      <Icon name="review" size={18} />
      <span className="card-title">{t('review.dueCard')}</span>
      <span className="muted">{days === null ? t('review.notYet') : t('review.daysAgo', { n: days })}</span>
    </a>
  );
}
