// Projects with progress, next step and deadline.
import { useMemo, useState } from 'react';
import { compareTasks, descendants, isOpen, progress } from '../../core/tasks.ts';
import { compareTitles } from '../../core/text.ts';
import type { Item } from '../../core/types.ts';
import { useI18n } from '../app/i18n.ts';
import { isPlainKey, moveSelection, useKeydown } from '../app/keys.ts';
import { itemPath, navigate } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { Icon } from '../components/Icon.tsx';
import { statusLabel } from '../components/ItemView.tsx';
import { DueText } from '../components/tasks.tsx';
import { canHover, EmptyState } from '../components/ui.tsx';

export function ProjectsView() {
  const s = useStore();
  const { t, lang } = useI18n();
  const [index, setIndex] = useState(0);
  const projects = useMemo(() => {
    const order: Record<string, number> = { active: 0, paused: 1, done: 2 };
    return s
      .list((i) => i.type === 'project')
      .sort((a, b) => (order[a.status ?? 'active'] ?? 0) - (order[b.status ?? 'active'] ?? 0) || compareTitles(a.title, b.title));
  }, [s.version]);
  const selected = projects[Math.min(index, projects.length - 1)];

  useKeydown((e) => {
    if (!isPlainKey(e)) return;
    const next = moveSelection(e, index, projects.length);
    if (next !== null) {
      e.preventDefault();
      setIndex(next);
    } else if (e.key === 'Enter' && selected) {
      e.preventDefault();
      navigate(itemPath(selected.id));
    }
  });

  const create = () => {
    const p = store.create({ type: 'project', title: t('item.untitled') });
    navigate(itemPath(p.id));
  };

  return (
    <div className="view">
      <header className="view-header">
        <h1>{t('nav.projects')}</h1>
        <span className="spacer" />
        <button className="button" onClick={create}>
          <Icon name="plus" size={15} /> {t('project.new')}
        </button>
      </header>
      {projects.length === 0 && <EmptyState icon="folder">{t('project.empty')}</EmptyState>}
      <ul className="project-list">
        {projects.map((p) => (
          <ProjectCard
            key={p.id}
            project={p}
            selected={p === selected}
            onSelect={() => setIndex(projects.indexOf(p))}
            statusText={statusLabel(p.status ?? 'active', lang)}
          />
        ))}
      </ul>
    </div>
  );
}

function ProjectCard({
  project,
  selected,
  onSelect,
  statusText,
}: {
  project: Item;
  selected: boolean;
  onSelect: () => void;
  statusText: string;
}) {
  const s = useStore();
  const { t } = useI18n();
  const all = descendants(project.id, (id) => s.childrenOf(id));
  const tasks = all.filter((i) => i.type === 'task');
  const p = progress(tasks);
  const next = tasks.filter(isOpen).sort(compareTasks)[0];
  const notes = all.filter((i) => i.type !== 'task').length;
  return (
    <li
      className={`project-card${selected ? ' selected' : ''} status-${project.status}`}
      onMouseEnter={canHover ? onSelect : undefined}
      onClick={() => navigate(itemPath(project.id))}
      ref={(el) => {
        if (selected) el?.scrollIntoView({ block: 'nearest' });
      }}
    >
      <div className="project-head">
        <Icon name="folder" />
        <span className="project-title">{project.title}</span>
        {project.status !== 'active' && <span className="status-chip">{statusText}</span>}
        {project.due && <DueText due={project.due} overdue={isOpen(project) && project.due < s.today()} />}
      </div>
      <div className="progress" aria-label={`${p.done}/${p.total}`}>
        <span style={{ width: `${(100 * p.done) / Math.max(1, p.total)}%` }} />
      </div>
      <div className="project-meta">
        <span>{t('project.progress', { done: p.done, total: p.total })}</span>
        {notes > 0 && <span>{t('project.notes', { n: notes })}</span>}
        {next ? (
          <span className="next-step">
            {t('project.next')}: {next.title}
          </span>
        ) : (
          isOpen(project) && <span className="warn-text">{t('project.noNext')}</span>
        )}
      </div>
    </li>
  );
}
