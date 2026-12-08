// The task list on the Today page: one list (overdue first, then due and
// scheduled today) with the most urgent five shown, then the next seven days
// and what got done as one line under it. Tasks with time reserved today
// are on the timeline instead, unless overdue.
import { useMemo, useState } from 'react';
import { planForDay } from '../../core/tasks.ts';
import { msToLocal } from '../../core/time.ts';
import { useI18n } from '../app/i18n.ts';
import { useStore } from '../app/store.ts';
import { Icon } from '../components/Icon.tsx';
import { QuickAddTask, TaskRow, useTaskKeys } from '../components/tasks.tsx';
import { calendarEntries } from '../lib/calendar.ts';
import { timedTaskIds, todayTasks } from '../lib/today.ts';
import { useTodayOption } from './TodayView.tsx';

/** Tasks shown before "Show more". */
const LIMIT = 5;

export function DayPlanner() {
  const s = useStore();
  const { t } = useI18n();
  const today = s.today();
  const timelineOn = useTodayOption('timeline');
  const plan = useMemo(
    () => planForDay(s.items.values(), today, 7, (iso) => msToLocal(iso, s.tz).slice(0, 10) === today),
    [s.version, today],
  );
  const onTimeline = useMemo(
    () => (timelineOn ? timedTaskIds(calendarEntries(s.items.values(), today, today, s.tz), today) : new Set<string>()),
    [s.version, today, timelineOn],
  );
  const list = useMemo(() => todayTasks(plan, onTimeline), [plan, onTimeline]);
  const [all, setAll] = useState(false);
  const [upcoming, setUpcoming] = useState(false);
  const shown = all ? list : list.slice(0, LIMIT);
  const { selected, setIndex, dialogs } = useTaskKeys(shown);

  return (
    <div className="panel planner">
      <h3>
        <Icon name="task" size={14} /> {t('today.tasks')}
        {list.length > 0 && <span className="count">{list.length}</span>}
        {plan.overdue.length > 0 && <span className="overdue-count">{t('today.overdueN', { n: plan.overdue.length })}</span>}
      </h3>
      <QuickAddTask defaults={{ due: today }} placeholder={t('today.addTask')} />
      {list.length === 0 ? (
        <p className="calm">
          <Icon name="checkCircle" size={16} /> {t('today.clear')}
        </p>
      ) : (
        <ul className="rows">
          {shown.map((task, i) => (
            <TaskRow key={task.id} task={task} selected={task === selected} onSelect={() => setIndex(i)} />
          ))}
        </ul>
      )}
      {list.length > LIMIT && (
        <button type="button" className="button ghost small planner-more" onClick={() => setAll((v) => !v)}>
          {all ? t('today.fewerTasks') : t('today.moreTasks', { n: list.length - LIMIT })}
        </button>
      )}
      {(plan.upcoming.length > 0 || plan.doneToday.length > 0) && (
        <p className="planner-foot muted small">
          {plan.upcoming.length > 0 && (
            <button type="button" className="link-button" aria-expanded={upcoming} onClick={() => setUpcoming((v) => !v)}>
              <Icon name="down" size={12} className={upcoming ? 'flip-up' : undefined} /> {t('today.upcoming')}: {plan.upcoming.length}
            </button>
          )}
          {plan.upcoming.length > 0 && plan.doneToday.length > 0 && <span aria-hidden="true"> · </span>}
          {plan.doneToday.length > 0 && (
            <span className="done-today">
              <Icon name="checkCircle" size={13} /> {t('today.doneCount', { n: plan.doneToday.length })}
            </span>
          )}
        </p>
      )}
      {upcoming && (
        <ul className="rows compact">
          {plan.upcoming.map((task) => (
            <TaskRow key={task.id} task={task} />
          ))}
        </ul>
      )}
      {dialogs}
    </div>
  );
}
