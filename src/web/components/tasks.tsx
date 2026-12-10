// Task building blocks: rows with a checkbox and chips, keyboard handling for
// task lists, quick add, the task/project field editors and subtask panels.
import { useMemo, useState } from 'react';
import { parseTaskInput } from '../../core/dateinput.ts';
import { compareTasks, descendants, isOpen, isOverdue, priorityLabel, progress } from '../../core/tasks.ts';
import { addMinutesLocal, minutesBetween, nowLocal } from '../../core/time.ts';
import type { Item, ItemInput } from '../../core/types.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { isPlainKey, moveSelection, useKeydown } from '../app/keys.ts';
import { itemPath, navigate } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import { createClickGuard } from '../lib/click-guard.ts';
import { dueLabel, itemLabel, timeLabel } from '../lib/format.ts';
import { DateInput } from './DateInput.tsx';
import { Icon, TYPE_ICON } from './Icon.tsx';
import { ItemPicker } from './ItemPicker.tsx';
import { canHover, Modal } from './ui.tsx';

export function DueChip({ task }: { task: Item }) {
  const s = useStore();
  if (!task.due) return null;
  return <DueText due={task.due} overdue={isOverdue(task, s.today(), nowLocal(s.tz))} />;
}

export function DueText({ due, overdue = false }: { due: string; overdue?: boolean }) {
  const { lang } = useI18n();
  const s = useStore();
  const today = s.today();
  const isToday = due.slice(0, 10) === today;
  return (
    <span className={`chip-due${overdue ? ' overdue' : isToday ? ' today' : ''}`}>
      <Icon name="calendar" size={12} /> {dueLabel(due, today, lang)}
    </span>
  );
}

export function PriorityFlag({ priority }: { priority: number }) {
  if (!priority) return null;
  return (
    <span className={`priority p${4 - priority}`} title={priorityLabel(priority)}>
      <Icon name="flag" size={12} /> {priorityLabel(priority)}
    </span>
  );
}

/** Shared by every checkbox: after a click, the next row may already sit under the cursor (#24). */
const allowCheckClick = createClickGuard(500);

export function TaskCheckbox({ task }: { task: Item }) {
  const { t } = useI18n();
  const complete = useComplete();
  const done = task.status === 'done';
  return (
    <button
      className={`task-check${done ? ' done' : ''}${task.status === 'cancelled' ? ' cancelled' : ''} p${task.priority ? 4 - task.priority : 0}`}
      role="checkbox"
      aria-checked={done}
      aria-label={done ? t('task.reopen') : t('task.complete')}
      onClick={(e) => {
        e.stopPropagation();
        if (allowCheckClick(e.detail)) complete(task);
      }}
    >
      {done && <Icon name="checkCircle" size={18} />}
    </button>
  );
}

export function completeWithUndo(task: Item, message: string, undo: string, nextMessage?: (due: string) => string): void {
  const result = store.toggleDone(task.id);
  const restore = () =>
    store.update(task.id, {
      status: task.status ?? 'todo',
      due: task.due,
      start: task.start,
      end: task.end,
      rrule: task.rrule,
      exdates: task.exdates,
      props: task.props,
    });
  if (result === 'done') toast(message, { action: { label: undo, run: restore } });
  else if (result === 'next') {
    const due = store.get(task.id)?.due ?? store.get(task.id)?.start;
    toast(due && nextMessage ? nextMessage(due) : message, { action: { label: undo, run: restore } });
  }
}

/** completeWithUndo with the messages filled in. */
export function useComplete(): (task: Item) => void {
  const { t, lang } = useI18n();
  return (task) =>
    completeWithUndo(task, t('task.completed', { title: task.title }), t('common.undo'), (due) =>
      t('task.completedNext', { date: dueLabel(due, store.today(), lang) }),
    );
}

export function TaskRow({
  task,
  selected = false,
  onSelect,
  showParent = true,
  actions,
}: {
  task: Item;
  selected?: boolean;
  onSelect?: () => void;
  showParent?: boolean;
  actions?: React.ReactNode;
}) {
  const s = useStore();
  const { lang, t } = useI18n();
  const parent = showParent ? s.get(task.parentId) : undefined;
  const subtasks = s.childrenOf(task.id).filter((c) => c.type === 'task');
  const sub = progress(subtasks);
  const scheduled = task.start && task.start.length > 10 ? task.start : null;
  return (
    <li
      className={`row task-row${selected ? ' selected' : ''}${isOpen(task) ? '' : ' closed'}`}
      aria-selected={selected}
      onMouseEnter={canHover ? onSelect : undefined}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button, a, input')) return;
        navigate(itemPath(task.id));
      }}
      ref={(el) => {
        if (selected) el?.scrollIntoView({ block: 'nearest' });
      }}
    >
      <TaskCheckbox task={task} />
      <div className="row-main">
        <div className="row-title">{task.title}</div>
        <div className="row-meta">
          <DueChip task={task} />
          {scheduled && (
            <span className="chip-time">
              <Icon name="clock" size={12} /> {timeLabel(scheduled, lang)}
              {task.end && task.end.length > 10 ? `–${timeLabel(task.end, lang)}` : ''}
            </span>
          )}
          <PriorityFlag priority={task.priority} />
          {task.status === 'doing' || task.status === 'waiting' ? <span className="status-chip">{t(`status.${task.status}` as MessageKey)}</span> : null}
          {task.rrule && <Icon name="repeat" size={12} />}
          {sub.total > 0 && (
            <span className={`subtask-chip${sub.done === sub.total ? ' all-done' : ''}`} title={t('task.subtasks')}>
              <Icon name="task" size={12} /> {t('task.subtaskProgress', { done: sub.done, total: sub.total })}
            </span>
          )}
          {parent && (
            <a className="parent-chip" href={`#${itemPath(parent.id)}`}>
              <Icon name={TYPE_ICON[parent.type]} size={12} /> {itemLabel(parent, lang)}
            </a>
          )}
          {task.tags.map((tag) => (
            <a key={tag} className="tag" href={`#/tag/${encodeURIComponent(tag)}`}>
              #{tag}
            </a>
          ))}
        </div>
      </div>
      {actions && <div className="row-actions">{actions}</div>}
    </li>
  );
}

/**
 * Keyboard control for a list of tasks: J/K move, X done, Enter open,
 * D due date, 1/2/3/0 priority, M move to a project, Del delete.
 * Returns the selected index and the dialogs it may show.
 */
export function useTaskKeys(tasks: Item[], enabled = true) {
  const { t } = useI18n();
  const complete = useComplete();
  const [index, setIndex] = useState(0);
  const [dialog, setDialog] = useState<null | { kind: 'due' | 'move'; task: Item }>(null);
  const selected = tasks[Math.min(index, tasks.length - 1)];

  useKeydown((e) => {
    if (dialog || !isPlainKey(e)) return;
    const next = moveSelection(e, index, tasks.length);
    if (next !== null) {
      e.preventDefault();
      setIndex(next);
      return;
    }
    if (!selected) return;
    const key = e.key.toLowerCase();
    if (key === 'enter') navigate(itemPath(selected.id));
    else if (key === 'x') complete(selected);
    else if (key === 'd') setDialog({ kind: 'due', task: selected });
    else if (key === 'm') setDialog({ kind: 'move', task: selected });
    else if (['0', '1', '2', '3'].includes(key)) store.update(selected.id, { priority: key === '0' ? 0 : 4 - Number(key) });
    else if (key === 'delete' || key === 'backspace') store.remove(selected.id);
    else return;
    e.preventDefault();
  }, enabled);

  const dialogs = dialog ? (
    dialog.kind === 'due' ? (
      <DueDialog task={dialog.task} onClose={() => setDialog(null)} />
    ) : (
      <ItemPicker
        title={t('item.belongsTo')}
        types={['project', 'course', 'task']}
        exclude={[dialog.task.id]}
        createType="project"
        onClose={() => setDialog(null)}
        onPick={(pick) => {
          const target = 'item' in pick ? pick.item : store.create({ type: 'project', title: pick.create });
          store.update(dialog.task.id, { parentId: target.id, inbox: false });
          setDialog(null);
        }}
      />
    )
  ) : null;

  return { index, setIndex, selected, dialogs };
}

export function DueDialog({ task, onClose }: { task: Item; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal onClose={onClose} label={t('task.due')} top>
      <div className="picker">
        <div className="picker-title">
          {t('task.due')}: {task.title}
        </div>
        <DateInput value={task.due} autoFocus className="big" onChange={(due) => store.update(task.id, { due })} onDone={onClose} />
        <p className="muted small">{t('date.help')}</p>
      </div>
    </Modal>
  );
}

/** "Add a task…" with quick-add syntax: @date #tag !1. */
export function QuickAddTask({ defaults = {}, placeholder, autoFocus = false }: { defaults?: ItemInput; placeholder?: string; autoFocus?: boolean }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const today = store.today();
  const parsed = text.trim() ? parseTaskInput(text, today) : null;
  const add = () => {
    if (!parsed?.title) return;
    store.create({
      ...defaults,
      type: 'task',
      title: parsed.title,
      tags: [...(defaults.tags ?? []), ...parsed.tags],
      priority: parsed.priority || defaults.priority || 0,
      due: parsed.due ?? defaults.due ?? null,
    });
    setText('');
  };
  return (
    <div className="quick-add">
      <Icon name="plus" size={16} />
      <input
        value={text}
        autoFocus={autoFocus}
        placeholder={placeholder ?? t('task.addPlaceholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          } else if (e.key === 'Escape') {
            setText('');
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {parsed && (parsed.due || parsed.priority > 0 || parsed.tags.length > 0) && (
        <span className="quick-add-preview">
          {parsed.due && <DueText due={parsed.due} />}
          <PriorityFlag priority={parsed.priority} />
          {parsed.tags.map((tag) => (
            <span key={tag} className="tag">
              #{tag}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

/** Task fields on the item page: due, priority, time block. */
export function TaskFields({ item }: { item: Item }) {
  const { t } = useI18n();
  return (
    <>
      <div className="prop">
        <span className="prop-label">{t('task.due')}</span>
        <span className="prop-value">
          <DateInput value={item.due} onChange={(due) => store.update(item.id, { due })} />
        </span>
      </div>
      <div className="prop">
        <span className="prop-label">{t('task.priority')}</span>
        <span className="prop-value">
          <PrioritySelect value={item.priority} onChange={(priority) => store.update(item.id, { priority })} />
        </span>
      </div>
      <div className="prop">
        <span className="prop-label">{t('task.scheduled')}</span>
        <span className="prop-value">
          <DateInput
            value={item.start}
            placeholder={t('task.scheduledPlaceholder')}
            onChange={(start) => {
              if (!start) store.update(item.id, { start: null, end: null });
              else if (start.length > 10) {
                const minutes =
                  item.start && item.end && item.start.length > 10 ? Math.max(15, minutesBetween(item.start, item.end, store.tz)) : 60;
                store.update(item.id, { start, end: addMinutesLocal(start, minutes, store.tz) });
              } else store.update(item.id, { start, end: null });
            }}
          />
          {item.start && item.end && item.start.length > 10 && (
            <>
              <span className="muted">–</span>
              <DateInput value={item.end} onChange={(end) => store.update(item.id, { end })} />
            </>
          )}
        </span>
      </div>
    </>
  );
}

export function PrioritySelect({ value, onChange }: { value: number; onChange: (p: number) => void }) {
  const { t } = useI18n();
  return (
    <span className="segmented small">
      {[0, 3, 2, 1].map((p) => (
        <button key={p} className={value === p ? `active p${4 - p}` : ''} onClick={() => onChange(p)}>
          {p === 0 ? t('task.noPriority') : priorityLabel(p)}
        </button>
      ))}
    </span>
  );
}

/** Project fields: deadline. */
export function ProjectFields({ item }: { item: Item }) {
  const { t } = useI18n();
  return (
    <div className="prop">
      <span className="prop-label">{t('project.deadline')}</span>
      <span className="prop-value">
        <DateInput value={item.due} allowTime={false} onChange={(due) => store.update(item.id, { due })} />
      </span>
    </div>
  );
}

/** Tasks inside an item (subtasks of a task, tasks of a project or course). */
export function ChildTasksPanel({ item, title }: { item: Item; title: string }) {
  const s = useStore();
  const { t } = useI18n();
  const [showDone, setShowDone] = useState(false);
  const all = useMemo(
    () => (item.type === 'task' ? s.childrenOf(item.id) : descendants(item.id, (id) => s.childrenOf(id))).filter((c) => c.type === 'task'),
    [s.version, item.id],
  );
  const open = all.filter(isOpen).sort(compareTasks);
  const done = all.filter((x) => !isOpen(x));
  const p = progress(all);
  return (
    <section className="panel">
      <h3>
        <Icon name="task" size={14} /> {title}
        {p.total > 0 && (
          <span className="count">
            {p.done}/{p.total}
          </span>
        )}
      </h3>
      {p.total > 0 && (
        <div className="progress" aria-hidden="true">
          <span style={{ width: `${(100 * p.done) / Math.max(1, p.total)}%` }} />
        </div>
      )}
      <ul className="rows compact">
        {open.map((task) => (
          <TaskRow key={task.id} task={task} showParent={item.type !== 'task' && task.parentId !== item.id} />
        ))}
      </ul>
      <QuickAddTask defaults={{ parentId: item.id }} placeholder={item.type === 'task' ? t('task.addSubtask') : t('task.addPlaceholder')} />
      {done.length > 0 && (
        <button className="link-button small muted" onClick={() => setShowDone((v) => !v)}>
          {showDone ? t('task.hideDone') : t('task.showDone', { n: done.length })}
        </button>
      )}
      {showDone && (
        <ul className="rows compact">
          {done.map((task) => (
            <TaskRow key={task.id} task={task} showParent={false} />
          ))}
        </ul>
      )}
    </section>
  );
}
