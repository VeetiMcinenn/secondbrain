// Feature registration: each milestone plugs its views, sidebar entries,
// shortcuts, item-page fields and panels in here, keeping the shell small.
import { gotoKeys, routes } from './App.tsx';
import { NAV } from './components/Sidebar.tsx';
import { itemExtras, itemPanels, typeFieldEditors } from './components/ItemView.tsx';
import { AssistantPanel } from './components/assistant.tsx';
import { ChatView } from './components/chat.tsx';
import { ChildTasksPanel, ProjectFields } from './components/tasks.tsx';
import { EventFields, TaskAndRepeatFields } from './components/calendar-fields.tsx';
import { startReminders } from './app/reminders.ts';
import { CalendarView } from './views/CalendarView.tsx';
import { useI18n } from './app/i18n.ts';
import type { Item } from '../core/types.ts';
import { DayPlanner } from './views/DayPlanner.tsx';
import { SearchView } from './views/SearchView.tsx';
import { DailyNoteChip, JournalDay, JournalRoute, openJournal, ReviewChip } from './views/DailyNote.tsx';
import { ReviewView } from './views/ReviewView.tsx';
import { GraphView } from './views/GraphView.tsx';
import { StudyView } from './views/StudyView.tsx';
import { CourseEventKindField, CoursePanel, ExamChip, ExamCountdown, newCourse, newPeriod, PeriodFields, PeriodPanel } from './components/study.tsx';
import { commandProviders } from './components/CommandPalette.tsx';
import { store } from './app/store.ts';
import { navigate } from './app/router.ts';
import { ProjectsView } from './views/ProjectsView.tsx';
import { TasksView } from './views/TasksView.tsx';
import { InboxChip, RecentlyEdited, todayChips, todayOptions, todaySections } from './views/TodayView.tsx';
import { HolidayChip, StatusChip, WeatherChip } from './components/briefing.tsx';
import { hueCommands } from './components/hue.tsx';
import { TodayTimeline } from './components/timeline.tsx';
import { LightsView } from './views/LightsView.tsx';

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
todaySections.push({ key: 'tasks', label: 'today.tasks', render: () => <DayPlanner /> });

// ── Milestone 4: calendar, repeating events and tasks, reminders ─────
NAV.splice(3, 0, { path: '/calendar', icon: 'calendar', label: 'nav.calendar', keys: 'G C' });
routes.calendar = (route) => <CalendarView route={route} />;
gotoKeys.c = '/calendar';
typeFieldEditors.event = EventFields; // milestone 7 adds the course event kind below
todaySections.unshift({ key: 'timeline', label: 'today.agenda', render: () => <TodayTimeline /> });
startReminders();

// ── Milestone 5: search and the command palette ──────────────────────
NAV.push({ path: '/search', icon: 'search', label: 'nav.search', keys: '/' });
routes.search = (route) => <SearchView route={route} />;

// ── Milestone 6: daily note and weekly review ────────────────────────
NAV.splice(NAV.findIndex((n) => n.path === '/search'), 0, { path: '/review', icon: 'review', label: 'nav.review', keys: 'G R' });
routes.review = () => <ReviewView />;
routes.journal = (route) => <JournalRoute route={route} />;
gotoKeys.r = '/review';
gotoKeys.j = '/journal';
typeFieldEditors.journal = JournalDay;
todayChips.push({ key: 'chip:daily', label: 'daily.card', render: () => <DailyNoteChip /> });
todayChips.push({ key: 'chip:review', label: 'today.cz.review', render: () => <ReviewChip /> });
commandProviders.push((_ctx, { t }, other) => [
  { id: 'daily-note', label: t('palette.daily'), keywords: [other.t('palette.daily'), 'journal', 'päiväkirja'], icon: 'book', keys: 'G J', run: () => openJournal(store.today()) },
]);

// ── Graph view: how ideas connect ────────────────────────────────────
NAV.splice(NAV.findIndex((n) => n.path === '/search'), 0, { path: '/graph', icon: 'graph', label: 'nav.graph', keys: 'G G' });
routes.graph = (route) => <GraphView route={route} />;
gotoKeys.g = '/graph';
commandProviders.push((ctx, { t }, other) => {
  const item = ctx.route.parts[0] === 'item' ? store.get(ctx.route.parts[1]) : undefined;
  if (!item) return [];
  return [
    {
      id: 'item-graph',
      label: t('palette.graph', { title: item.title }),
      keywords: [other.t('palette.graph', { title: item.title }), 'graph', 'verkko'],
      icon: 'graph',
      run: () => navigate(`/graph?focus=${encodeURIComponent(item.id)}`),
    },
  ];
});

// ── Milestone 7: study periods and courses ───────────────────────────
NAV.splice(NAV.findIndex((n) => n.path === '/projects') + 1, 0, { path: '/study', icon: 'cap', label: 'nav.study', keys: 'G U' });
routes.study = (route) => <StudyView route={route} />;
gotoKeys.u = '/study';
typeFieldEditors.period = PeriodFields;
typeFieldEditors.event = ({ item }) => (
  <>
    <EventFields item={item} />
    <CourseEventKindField item={item} />
  </>
);
itemPanels.course = ({ item }) => (
  <>
    <CoursePanel item={item} />
    <ProjectTasks item={item} />
  </>
);
itemPanels.period = PeriodPanel;
todaySections.push({ key: 'exams', label: 'today.cz.examCard', render: () => <ExamCountdown within={3} /> });
todayChips.push({ key: 'chip:exams', label: 'today.cz.exams', render: () => <ExamChip cardDays={3} /> });
commandProviders.push((_ctx, { t, typeName }, other) => [
  {
    id: 'new-course',
    label: t('palette.new', { type: typeName('course').toLowerCase() }),
    keywords: [other.t('palette.new', { type: other.typeName('course').toLowerCase() })],
    icon: 'cap',
    run: () => {
      const today = store.today();
      const period = store.list((i) => i.type === 'period' && !!i.start && i.start <= today && today <= (i.end ?? i.start)).at(0);
      newCourse(period, t);
    },
  },
  {
    id: 'new-period',
    label: t('palette.new', { type: typeName('period').toLowerCase() }),
    keywords: [other.t('palette.new', { type: other.typeName('period').toLowerCase() })],
    icon: 'layers',
    run: () => newPeriod(t),
  },
]);

// ── Milestone 8: the optional AI assistant ───────────────────────────
NAV.splice(NAV.findIndex((n) => n.path === '/search') + 1, 0, { path: '/ask', icon: 'sparkle', label: 'nav.ask', keys: 'G A', visible: () => store.ai.enabled });
routes.ask = () => <ChatView />;
gotoKeys.a = '/ask';
itemExtras.push(AssistantPanel);
commandProviders.push((_ctx, { t }, other) =>
  store.ai.enabled
    ? [{ id: 'ask', label: t('palette.ask'), keywords: [other.t('palette.ask'), 'ai', 'assistant', 'avustaja', 'chat', 'keskustelu', 'question', 'kysymys'], icon: 'sparkle', keys: 'G A', run: () => navigate('/ask') }]
    : [],
);

// ── The Today page's top line: what is next, the weather, holidays ───
todayChips.push({ key: 'chip:next', label: 'today.cz.next', render: () => <StatusChip /> });
todayChips.push({ key: 'chip:weather', label: 'weather.title', render: () => <WeatherChip /> });
todayChips.push({ key: 'chip:holiday', label: 'today.cz.holiday', render: () => <HolidayChip /> });

// ── Philips Hue: control the lights ──────────────────────────────────
NAV.push({ path: '/lights', icon: 'bulb', label: 'nav.lights', keys: 'G L', visible: () => store.hue.enabled });
routes.lights = () => <LightsView />;
gotoKeys.l = '/lights';
commandProviders.push((_ctx, i18n, other) => hueCommands(i18n, other));

// ── Commute (HSL): when to leave for the day's events ────────────────
todayOptions.push({ key: 'opt:trips', label: 'today.cz.trips' });

// ── Today page: inbox chip, recently edited (off by default), top-line order ──
todayChips.push({ key: 'chip:inbox', label: 'today.inbox', render: () => <InboxChip /> });
todaySections.push({ key: 'recent', label: 'today.recent', render: () => <RecentlyEdited />, defaultHidden: true });
{
  const order = ['chip:next', 'chip:weather', 'chip:exams', 'chip:holiday', 'chip:inbox', 'chip:daily', 'chip:review'];
  const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
  todayChips.sort((a, b) => rank(a.key) - rank(b.key));
}
