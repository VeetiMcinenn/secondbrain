// Tasks: everything open, grouped by when it is due; plus waiting and done.
import { useMemo, useState } from 'react';
import { compareTasks, isOpen, isSubtask } from '../../core/tasks.ts';
import { addDays, startOfWeek } from '../../core/time.ts';
import type { Item } from '../../core/types.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { useRoute } from '../app/router.ts';
import { useStore } from '../app/store.ts';
import { QuickAddTask, TaskRow, useTaskKeys } from '../components/tasks.tsx';
import { EmptyState, Kbd } from '../components/ui.tsx';

type Filter = 'open' | 'waiting' | 'done';

interface Group {
  key: MessageKey;
  tasks: Item[];
}

function groupByDue(tasks: Item[], today: string): Group[] {
  const tomorrow = addDays(today, 1);
  const weekEnd = addDays(startOfWeek(today), 6);
  const groups: Record<string, Item[]> = { overdue: [], today: [], tomorrow: [], week: [], later: [], none: [] };
  for (const t of tasks) {
    const due = t.due?.slice(0, 10);
    if (!due) groups.none.push(t);
    else if (due < today) groups.overdue.push(t);
    else if (due === today) groups.today.push(t);
    else if (due === tomorrow) groups.tomorrow.push(t);
    else if (due <= weekEnd) groups.week.push(t);
    else groups.later.push(t);
  }
  const keys: [string, MessageKey][] = [
    ['overdue', 'tasks.overdue'],
    ['today', 'tasks.today'],
    ['tomorrow', 'tasks.tomorrow'],
    ['week', 'tasks.thisWeek'],
    ['later', 'tasks.later'],
    ['none', 'tasks.noDate'],
  ];
  return keys.map(([k, key]) => ({ key, tasks: groups[k].sort(compareTasks) })).filter((g) => g.tasks.length > 0);
}

export function TasksView() {
  const s = useStore();
  const route = useRoute();
  const { t } = useI18n();
  const filter = (route.params.get('show') as Filter | null) ?? 'open';
  const [project, setProject] = useState<string>('');
  const today = s.today();

  const projects = useMemo(
    () => s.list((i) => (i.type === 'project' || i.type === 'course') && isOpen(i)).sort((a, b) => a.title.localeCompare(b.title, 'fi')),
    [s.version],
  );

  const tasks = useMemo(() => {
    const inProject = (task: Item): boolean => {
      if (!project) return true;
      let cursor: Item | undefined = task;
      for (let depth = 0; cursor && depth < 10; depth++) {
        if (cursor.parentId === project) return true;
        cursor = s.get(cursor.parentId);
      }
      return false;
    };
    // Subtasks are counted on their task's row ("1/3 subtasks") instead of listed on their own.
    return s.list((i) => i.type === 'task' && !isSubtask(i, (id) => s.get(id)) && inProject(i));
  }, [s.version, project]);

  const groups: Group[] = useMemo(() => {
    if (filter === 'done') {
      const done = tasks
        .filter((x) => !isOpen(x))
        .sort((a, b) => ((a.completedAt ?? '') < (b.completedAt ?? '') ? 1 : -1))
        .slice(0, 100);
      return done.length ? [{ key: 'tasks.done', tasks: done }] : [];
    }
    if (filter === 'waiting') {
      const waiting = tasks.filter((x) => x.status === 'waiting').sort(compareTasks);
      return waiting.length ? [{ key: 'status.waiting', tasks: waiting }] : [];
    }
    return groupByDue(
      tasks.filter((x) => isOpen(x) && x.status !== 'waiting'),
      today,
    );
  }, [tasks, filter, today]);

  const flat = groups.flatMap((g) => g.tasks);
  const { selected, setIndex, dialogs } = useTaskKeys(flat);

  const tab = (key: Filter, label: MessageKey) => (
    <a role="tab" aria-selected={filter === key} className={filter === key ? 'active' : ''} href={`#/tasks${key === 'open' ? '' : `?show=${key}`}`}>
      {t(label)}
    </a>
  );

  return (
    <div className="view">
      <header className="view-header">
        <h1>{t('nav.tasks')}</h1>
        <span className="subtitle">{t('tasks.openCount', { n: tasks.filter(isOpen).length })}</span>
      </header>
      <div className="toolbar">
        <div className="segmented" role="tablist">
          {tab('open', 'tasks.open')}
          {tab('waiting', 'status.waiting')}
          {tab('done', 'tasks.done')}
        </div>
        <select value={project} onChange={(e) => setProject(e.target.value)} aria-label={t('nav.projects')}>
          <option value="">{t('tasks.allProjects')}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      </div>
      {filter === 'open' && <QuickAddTask defaults={project ? { parentId: project } : {}} />}
      {groups.length === 0 && <EmptyState icon="task">{t('tasks.empty')}</EmptyState>}
      {groups.map((group) => (
        <section key={group.key} className="task-group">
          <h3 className={group.key === 'tasks.overdue' ? 'danger' : ''}>
            {t(group.key)} <span className="count">{group.tasks.length}</span>
          </h3>
          <ul className="rows">
            {group.tasks.map((task) => (
              <TaskRow key={task.id} task={task} selected={task === selected} onSelect={() => setIndex(flat.indexOf(task))} />
            ))}
          </ul>
        </section>
      ))}
      {flat.length > 0 && (
        <p className="help">
          <Kbd>X</Kbd> {t('tasks.keyDone')} · <Kbd>D</Kbd> {t('tasks.keyDue')} · <Kbd>1</Kbd>–<Kbd>3</Kbd> {t('tasks.keyPriority')} · <Kbd>M</Kbd>{' '}
          {t('tasks.keyMove')} · <Kbd>Enter</Kbd> {t('tasks.keyOpen')}
        </p>
      )}
      {dialogs}
    </div>
  );
}
