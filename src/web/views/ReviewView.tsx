// The weekly review: clear the inbox, decide on overdue and stale tasks, give
// stuck projects a next step, look at the next two weeks and at what got
// done. The lists come from core/review.ts.
import { useMemo, useState, type ReactNode } from 'react';
import { STALE_DAYS, WAITING_DAYS, weeklyReview, type ComingUp } from '../../core/review.ts';
import { msToLocal } from '../../core/time.ts';
import type { Item } from '../../core/types.ts';
import { useNow } from '../app/hooks.ts';
import { useI18n } from '../app/i18n.ts';
import { itemPath, navigate } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import { Icon, TYPE_ICON, type IconName } from '../components/Icon.tsx';
import { DueDialog, TaskRow, useTaskKeys } from '../components/tasks.tsx';
import { ItemRow } from '../components/ui.tsx';
import { ago, dayLabel, numericDate, relativeDay, timeLabel } from '../lib/format.ts';
import { openJournal } from './DailyNote.tsx';

function Section({
  icon,
  title,
  hint,
  count,
  children,
  open = true,
}: {
  icon: IconName;
  title: string;
  hint?: string;
  count: number;
  children: ReactNode;
  open?: boolean;
}) {
  const { t } = useI18n();
  return (
    <section className={`review-section${count === 0 ? ' clear' : ''}`}>
      <details open={open && count > 0}>
        <summary>
          <Icon name={icon} size={15} />
          <span className="review-title">{title}</span>
          {count > 0 ? <span className="count">{count}</span> : <span className="review-ok">✓ {t('review.allClear')}</span>}
        </summary>
        {hint && count > 0 && <p className="review-hint">{hint}</p>}
        {count > 0 && children}
      </details>
    </section>
  );
}

export function ReviewView() {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow(60_000);
  const today = s.today();
  const [rescheduling, setRescheduling] = useState<Item | null>(null);
  const staleDays = typeof s.settings.staleDays === 'number' && s.settings.staleDays > 0 ? s.settings.staleDays : STALE_DAYS;
  const review = useMemo(
    () =>
      weeklyReview({
        items: s.items.values(),
        today,
        tz: s.tz,
        nowLocal: msToLocal(now, s.tz),
        staleDays,
      }),
    [s.version, today, Math.floor(now / 3_600_000), staleDays],
  );
  const comingTasks = review.comingUp.filter((c) => c.item.type === 'task').map((c) => c.item);
  const keyed = [...review.overdue, ...review.stale, ...comingTasks];
  const { selected, setIndex, dialogs } = useTaskKeys(keyed);
  const last = typeof s.settings.lastReview === 'string' ? s.settings.lastReview : null;

  const taskRow = (task: Item, actions?: ReactNode) => (
    <TaskRow key={task.id} task={task} selected={task === selected} onSelect={() => setIndex(keyed.indexOf(task))} actions={actions} />
  );
  const reschedule = (task: Item) => (
    <button className="button ghost small" onClick={() => setRescheduling(task)} title="D">
      <Icon name="calendar" size={13} /> {t('review.reschedule')}
    </button>
  );
  const keep = (task: Item) => {
    store.update(task.id, { props: { ...task.props, reviewed: today } });
    toast(t('review.kept', { title: task.title }));
  };
  const cancel = (task: Item) => {
    store.update(task.id, { status: 'cancelled' });
    toast(t('review.cancelled', { title: task.title }), { action: { label: t('common.undo'), run: () => store.update(task.id, { status: task.status }) } });
  };
  const finish = () => {
    store.updateSettings({ lastReview: today });
    toast(t('review.finished'));
  };

  // Coming up, grouped by day.
  const days = new Map<string, ComingUp[]>();
  for (const c of review.comingUp) days.set(c.date, [...(days.get(c.date) ?? []), c]);
  // "today" / "yesterday" read better in lower case in the middle of a sentence.
  const when = (date: string): string => {
    const rel = relativeDay(date, today, lang);
    return rel === dayLabel(date, lang, today) ? rel : rel.toLowerCase();
  };

  return (
    <div className="view review-view">
      <header className="view-header">
        <h1>{t('nav.review')}</h1>
        <span className="subtitle">
          {t('review.range', { from: numericDate(review.from, today), to: numericDate(review.to, today) })}
          {' · '}
          {last ? t('review.last', { date: when(last) }) : t('review.never')}
        </span>
      </header>

      <Section icon="inbox" title={t('review.inbox')} hint={t('review.inboxHint')} count={review.inbox.length}>
        <ul className="rows">
          {review.inbox.map((item) => (
            <ItemRow
              key={item.id}
              item={item}
              meta={<span>{ago(item.createdAt, now, lang, today, s.tz)}</span>}
              actions={
                <>
                  <button className="button ghost small" onClick={() => store.update(item.id, { type: 'task', inbox: false })}>
                    <Icon name="task" size={13} /> {t('inbox.task')}
                  </button>
                  <button className="button ghost small" onClick={() => store.update(item.id, { inbox: false })}>
                    <Icon name="archive" size={13} /> {t('inbox.file')}
                  </button>
                  <button className="icon-button small" aria-label={t('item.delete')} title={t('item.delete')} onClick={() => store.remove(item.id)}>
                    <Icon name="trash" size={14} />
                  </button>
                </>
              }
            />
          ))}
        </ul>
      </Section>

      <Section icon="flag" title={t('review.overdue')} hint={t('review.overdueHint')} count={review.overdue.length}>
        <ul className="rows">{review.overdue.map((task) => taskRow(task, reschedule(task)))}</ul>
      </Section>

      <Section icon="clock" title={t('review.stale')} hint={t('review.staleHint', { days: staleDays, waiting: Math.min(WAITING_DAYS, staleDays) })} count={review.stale.length}>
        <ul className="rows">
          {review.stale.map((task) =>
            taskRow(
              task,
              <>
                <span className="muted small">{ago(task.updatedAt, now, lang, today, s.tz)}</span>
                <button className="button ghost small" onClick={() => keep(task)}>
                  {t('review.keep')}
                </button>
                {reschedule(task)}
                <button className="button ghost small" onClick={() => cancel(task)}>
                  {t('review.cancel')}
                </button>
              </>,
            ),
          )}
        </ul>
      </Section>

      <Section icon="folder" title={t('review.stuck')} hint={t('review.stuckHint')} count={review.stuckProjects.length}>
        <ul className="rows">
          {review.stuckProjects.map((project) => (
            <ItemRow
              key={project.id}
              item={project}
              actions={
                <>
                  <button className="button ghost small" onClick={() => navigate(itemPath(project.id))}>
                    <Icon name="plus" size={13} /> {t('review.addStep')}
                  </button>
                  <button className="button ghost small" onClick={() => store.update(project.id, { status: 'paused' })}>
                    {t('review.pause')}
                  </button>
                </>
              }
            />
          ))}
        </ul>
      </Section>

      <Section icon="calendar" title={t('review.comingUp')} count={review.comingUp.length}>
        {[...days].map(([date, entries]) => (
          <div key={date} className="review-day">
            <h4>{relativeDay(date, today, lang) === dayLabel(date, lang, today) ? dayLabel(date, lang, today) : `${relativeDay(date, today, lang)} · ${dayLabel(date, lang, today)}`}</h4>
            <ul className="rows compact">
              {entries.map((c) =>
                c.item.type === 'task' ? (
                  taskRow(c.item)
                ) : (
                  <li key={c.item.id} className="row" onClick={() => navigate(itemPath(c.item.id))}>
                    <Icon name={c.kind === 'event' ? 'calendar' : TYPE_ICON[c.item.type]} className="row-icon" />
                    <div className="row-main">
                      <div className="row-title">
                        {c.kind === 'due' && <Icon name="flag" size={13} />} {c.item.title}
                      </div>
                      <div className="row-meta">
                        {c.kind === 'event' && c.item.start && c.item.start.length > 10 ? timeLabel(c.item.start, lang) : null}
                        {c.kind === 'due' ? t('review.deadline') : null}
                      </div>
                    </div>
                  </li>
                ),
              )}
            </ul>
          </div>
        ))}
      </Section>

      <Section icon="checkCircle" title={t('review.done')} count={review.done.length} open={false}>
        <ul className="rows compact">{review.done.map((task) => <TaskRow key={task.id} task={task} />)}</ul>
      </Section>

      <Section icon="book" title={t('review.journal')} count={review.journal.length}>
        <ul className="rows compact">
          {review.journal.map((entry) => (
            <ItemRow key={entry.id} item={entry} />
          ))}
        </ul>
        <button className="button ghost small" onClick={() => openJournal(today)}>
          <Icon name="edit" size={13} /> {t('review.writeToday')}
        </button>
      </Section>

      <footer className="review-footer">
        <button className="button" onClick={finish}>
          <Icon name="checkCircle" size={15} /> {t('review.finish')}
        </button>
        <span className="muted small">{t('review.finishHint')}</span>
      </footer>

      {rescheduling && <DueDialog task={rescheduling} onClose={() => setRescheduling(null)} />}
      {dialogs}
    </div>
  );
}
