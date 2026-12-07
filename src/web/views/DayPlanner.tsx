// The daily plan on the Today page: overdue, due today, scheduled today,
// the next seven days, and what got done.
import { useMemo } from 'react';
import { planForDay } from '../../core/tasks.ts';
import { msToLocal } from '../../core/time.ts';
import type { Item } from '../../core/types.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { useStore } from '../app/store.ts';
import { Icon } from '../components/Icon.tsx';
import { QuickAddTask, TaskRow, useTaskKeys } from '../components/tasks.tsx';

export function DayPlanner() {
  const s = useStore();
  const { t } = useI18n();
  const today = s.today();
  const plan = useMemo(
    () => planForDay(s.items.values(), today, 7, (iso) => msToLocal(iso, s.tz).slice(0, 10) === today),
    [s.version, today],
  );
  const flat = [...plan.overdue, ...plan.dueToday, ...plan.scheduledToday];
  const { selected, setIndex, dialogs } = useTaskKeys(flat);
  const section = (key: MessageKey, tasks: Item[], className = '') =>
    tasks.length > 0 && (
      <section className={`task-group ${className}`}>
        <h3 className={className}>
          {t(key)} <span className="count">{tasks.length}</span>
        </h3>
        <ul className="rows">
          {tasks.map((task) => (
            <TaskRow key={task.id} task={task} selected={task === selected} onSelect={() => setIndex(flat.indexOf(task))} />
          ))}
        </ul>
      </section>
    );

  return (
    <div className="planner">
      <QuickAddTask defaults={{ due: today }} placeholder={t('today.addTask')} />
      {flat.length === 0 && (
        <p className="calm">
          <Icon name="checkCircle" size={16} /> {t('today.clear')}
        </p>
      )}
      {section('tasks.overdue', plan.overdue, 'danger')}
      {section('today.dueToday', plan.dueToday)}
      {section('today.scheduled', plan.scheduledToday)}
      {plan.upcoming.length > 0 && (
        <details className="task-group">
          <summary>
            {t('today.upcoming')} <span className="count">{plan.upcoming.length}</span>
          </summary>
          <ul className="rows">
            {plan.upcoming.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </ul>
        </details>
      )}
      {plan.doneToday.length > 0 && (
        <p className="muted small done-today">
          <Icon name="checkCircle" size={14} /> {t('today.doneCount', { n: plan.doneToday.length })}
        </p>
      )}
      {dialogs}
    </div>
  );
}
