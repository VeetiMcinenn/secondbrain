// Feature registration: each milestone plugs its views, sidebar entries,
// shortcuts, item-page fields and panels in here, keeping the shell small.
import { gotoKeys, routes } from './App.tsx';
import { NAV } from './components/Sidebar.tsx';
import { itemPanels, typeFieldEditors } from './components/ItemView.tsx';
import { ChildTasksPanel, ProjectFields, TaskFields } from './components/tasks.tsx';
import { useI18n } from './app/i18n.ts';
import type { Item } from '../core/types.ts';
import { DayPlanner } from './views/DayPlanner.tsx';
import { ProjectsView } from './views/ProjectsView.tsx';
import { TasksView } from './views/TasksView.tsx';
import { todaySections } from './views/TodayView.tsx';

function Subtasks({ item }: { item: Item }) {
  const { t } = useI18n();
  return <ChildTasksPanel item={item} title={t('task.subtasks')} />;
}
function ProjectTasks({ item }: { item: Item }) {
  const { t } = useI18n();
  return <ChildTasksPanel item={item} title={t('nav.tasks')} />;
}

// ── Milestone 3: tasks, projects, daily planning ─────────────────────
NAV.splice(2, 0, { path: '/tasks', icon: 'task', label: 'nav.tasks', keys: 'G K' });
NAV.push({ path: '/projects', icon: 'folder', label: 'nav.projects', keys: 'G P' });
routes.tasks = () => <TasksView />;
routes.projects = () => <ProjectsView />;
gotoKeys.k = '/tasks';
gotoKeys.p = '/projects';
typeFieldEditors.task = TaskFields;
typeFieldEditors.project = ProjectFields;
itemPanels.task = Subtasks;
itemPanels.project = ProjectTasks;
itemPanels.course = ProjectTasks;
todaySections.push({ key: 'planner', render: () => <DayPlanner /> });
