// Feature registration: each milestone plugs its views, sidebar entries,
// shortcuts, item-page fields and panels in here, keeping the shell small.
import { gotoKeys, routes } from './App.tsx';
import { NAV } from './components/Sidebar.tsx';
import { itemPanels, typeFieldEditors } from './components/ItemView.tsx';
import { ChildTasksPanel, ProjectFields } from './components/tasks.tsx';
import { EventFields, TaskAndRepeatFields } from './components/calendar-fields.tsx';
import { startReminders } from './app/reminders.ts';
import { CalendarView, TodayAgenda } from './views/CalendarView.tsx';
import { useI18n } from './app/i18n.ts';
import type { Item } from '../core/types.ts';
import { DayPlanner } from './views/DayPlanner.tsx';
import { SearchView } from './views/SearchView.tsx';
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
typeFieldEditors.task = TaskAndRepeatFields;
typeFieldEditors.project = ProjectFields;
itemPanels.task = Subtasks;
itemPanels.project = ProjectTasks;
itemPanels.course = ProjectTasks;
todaySections.push({ key: 'planner', render: () => <DayPlanner /> });

// ── Milestone 4: calendar, repeating events and tasks, reminders ─────
NAV.splice(3, 0, { path: '/calendar', icon: 'calendar', label: 'nav.calendar', keys: 'G C' });
routes.calendar = (route) => <CalendarView route={route} />;
gotoKeys.c = '/calendar';
typeFieldEditors.event = EventFields;
todaySections.unshift({ key: 'agenda', render: () => <TodayAgenda /> });
startReminders();

// ── Milestone 5: search and the command palette ──────────────────────
NAV.push({ path: '/search', icon: 'search', label: 'nav.search', keys: '/' });
routes.search = (route) => <SearchView route={route} />;
