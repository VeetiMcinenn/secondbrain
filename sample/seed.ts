// Fictional sample data for the demo (`npm run demo`). Dates are relative to
// today so the demo always looks current. None of this is real personal data.
import { addDays, startOfWeek, weekday } from '../src/core/time.ts';
import type { Item, ItemInput } from '../src/core/types.ts';
import type { Store } from '../src/storage/store.ts';

interface Period {
  title: string;
  start: string;
  end: string;
}

/** University-style study periods (I–IV + summer) of the academic year containing `date`. */
export function studyPeriods(date: string): Period[] {
  const y = Number(date.slice(0, 4));
  const startYear = Number(date.slice(5, 7)) >= 8 ? y : y - 1;
  const n = startYear + 1;
  return [
    { title: `Period I ${startYear}`, start: `${startYear}-09-01`, end: `${startYear}-10-23` },
    { title: `Period II ${startYear}`, start: `${startYear}-10-26`, end: `${startYear}-12-18` },
    { title: `Period III ${n}`, start: `${n}-01-11`, end: `${n}-03-05` },
    { title: `Period IV ${n}`, start: `${n}-03-08`, end: `${n}-05-07` },
    { title: `Summer ${n}`, start: `${n}-05-31`, end: `${n}-08-13` },
  ];
}

/** Next date on or after `from` that falls on ISO weekday `wd` (1 = Monday). */
function onOrAfter(from: string, wd: number): string {
  return addDays(from, (wd - weekday(from) + 7) % 7);
}

export function seedSampleData(store: Store): { items: number } {
  const today = store.today();
  const d = (offset: number): string => addDays(today, offset);
  const at = (offset: number, time: string): string => `${d(offset)}T${time}`;
  const make = (input: ItemInput): Item => store.create(input);

  // ── Study periods and courses ─────────────────────────────────────
  const periods = studyPeriods(today).map((p) => make({ type: 'period', title: p.title, start: p.start, end: p.end }));
  const current =
    periods.find((p) => p.start! <= today && today <= p.end!) ?? periods.find((p) => p.start! > today) ?? periods[0];
  const periodEnd = current.end!;
  const firstMonday = onOrAfter(current.start!, 1);
  const examDay = (wd: number) => onOrAfter(addDays(periodEnd, -6), wd);

  const dsa = make({
    type: 'course',
    title: 'Data Structures and Algorithms',
    parentId: current.id,
    props: { code: 'CS-210', credits: 5, color: 'blue' },
    body: 'Lectures Mon 10–12, exercises Thu 14–16.\n\nCourse page: [[DSA course page]]',
  });
  const ui = make({
    type: 'course',
    title: 'Käyttöliittymien suunnittelu',
    parentId: current.id,
    props: { code: 'CS-240', credits: 5, color: 'violet' },
    body: 'Käyttöliittymäsuunnittelun perusteet. Harjoitustyö ryhmissä.',
  });
  const linalg = make({
    type: 'course',
    title: 'Linear Algebra II',
    parentId: current.id,
    props: { code: 'MAT-202', credits: 5, color: 'green' },
  });

  const previous = periods[periods.indexOf(current) - 1];
  if (previous) {
    make({ type: 'course', title: 'Johdatus tietokantoihin', parentId: previous.id, status: 'done', props: { code: 'CS-150', credits: 5, grade: '4', color: 'teal' } });
    make({ type: 'course', title: 'Academic English', parentId: previous.id, status: 'done', props: { code: 'LAN-110', credits: 2, grade: 'pass', color: 'pink' } });
  }

  const weekly = (wd: string): string => `FREQ=WEEKLY;BYDAY=${wd};UNTIL=${periodEnd.replaceAll('-', '')}`;
  make({ type: 'event', title: 'DSA lecture', start: `${onOrAfter(firstMonday, 1)}T10:15`, end: `${onOrAfter(firstMonday, 1)}T12:00`, rrule: weekly('MO'), parentId: dsa.id, props: { location: 'Exactum, C222', kind: 'lecture' } });
  make({ type: 'event', title: 'DSA exercise session', start: `${onOrAfter(firstMonday, 4)}T14:15`, end: `${onOrAfter(firstMonday, 4)}T16:00`, rrule: weekly('TH'), parentId: dsa.id, props: { kind: 'exercise' } });
  make({ type: 'event', title: 'Käyttöliittymät-luento', start: `${onOrAfter(firstMonday, 3)}T12:15`, end: `${onOrAfter(firstMonday, 3)}T14:00`, rrule: weekly('WE'), parentId: ui.id, props: { location: 'Porthania, P674', kind: 'lecture' } });
  make({ type: 'event', title: 'Linear Algebra lecture', start: `${onOrAfter(firstMonday, 2)}T09:15`, end: `${onOrAfter(firstMonday, 2)}T11:00`, rrule: weekly('TU'), parentId: linalg.id, props: { kind: 'lecture' } });

  make({ type: 'event', title: 'DSA exam', start: `${examDay(2)}T09:00`, end: `${examDay(2)}T12:00`, parentId: dsa.id, reminders: [1440], props: { location: 'Exam hall', kind: 'exam' } });
  make({ type: 'event', title: 'Linear Algebra II exam', start: `${examDay(4)}T13:00`, end: `${examDay(4)}T16:00`, parentId: linalg.id, reminders: [1440], props: { kind: 'exam' } });

  const thisMonday = startOfWeek(today);
  make({ type: 'task', title: 'DSA exercise set 6', parentId: dsa.id, due: `${today}T23:59`, priority: 3, tags: ['exercise'] });
  make({ type: 'task', title: 'DSA exercise set 7', parentId: dsa.id, due: `${addDays(thisMonday, 10)}T23:59`, priority: 2, tags: ['exercise'] });
  make({ type: 'task', title: 'DSA exercise set 5', parentId: dsa.id, due: d(-7), status: 'done', tags: ['exercise'] });
  make({ type: 'task', title: 'Harjoitustyön prototyyppi', parentId: ui.id, due: d(5), priority: 2, status: 'doing', body: 'Paperiprototyyppi + käytettävyystesti kahdelle käyttäjälle.' });
  make({ type: 'task', title: 'Käyttäjähaastattelut: yhteenveto', parentId: ui.id, due: d(-2), priority: 2 });
  make({ type: 'task', title: 'Linear Algebra problem sheet 4', parentId: linalg.id, due: d(2), priority: 1 });
  make({ type: 'task', title: 'Register for the DSA exam', parentId: dsa.id, due: d(3), priority: 3 });

  // ── People and resources ──────────────────────────────────────────
  make({ type: 'person', title: 'Matti Meikäläinen', body: 'Study buddy from DSA. Good at graph problems.', props: { email: 'matti@example.com' } });
  make({ type: 'person', title: 'Liisa Virtanen', body: 'Teaching assistant for Käyttöliittymien suunnittelu.', props: { email: 'liisa@example.com' } });
  make({ type: 'resource', title: 'DSA course page', props: { url: 'https://example.edu/cs-210' }, parentId: dsa.id });
  make({ type: 'resource', title: 'Deep Work', props: { url: 'https://en.wikipedia.org/wiki/Deep_Work', author: 'Cal Newport' }, tags: ['book', 'productivity'], body: 'Notes: schedule focus blocks; batch shallow work.' });
  make({ type: 'resource', title: 'Zettelkasten method', props: { url: 'https://en.wikipedia.org/wiki/Zettelkasten' }, tags: ['meta'] });

  // ── Projects with tasks and subtasks ──────────────────────────────
  const internship = make({ type: 'project', title: 'Summer internship applications', due: d(40), props: { color: 'orange' }, body: 'Goal: apply to at least five companies before the deadline rush.' });
  const cv = make({ type: 'task', title: 'Update CV', parentId: internship.id, priority: 2, due: d(4) });
  make({ type: 'task', title: 'Add the DSA course project', parentId: cv.id });
  make({ type: 'task', title: 'Ask Matti to proofread', parentId: cv.id, status: 'waiting' });
  make({ type: 'task', title: 'Write a cover letter template', parentId: internship.id, start: at(0, '13:00'), end: at(0, '14:30'), priority: 1 });
  make({ type: 'task', title: 'List five companies to apply to', parentId: internship.id, status: 'done' });

  const garden = make({ type: 'project', title: 'Balcony garden', status: 'paused', body: 'Herbs and cherry tomatoes next spring. South-facing balcony, about 6 hours of sun.' });
  make({ type: 'task', title: 'Order seeds', parentId: garden.id, due: d(60) });

  // ── Notes with links and tags ─────────────────────────────────────
  make({ type: 'note', title: 'How I take notes', tags: ['meta'], body: 'One idea per note, linked liberally. Inspired by the [[Zettelkasten method]].\n\n- Capture fast, file later (inbox)\n- Link new notes to at least one existing note\n- Weekly review keeps it tidy' });
  make({ type: 'note', title: 'Graph algorithms cheat sheet', parentId: dsa.id, tags: ['dsa'], body: '## Shortest paths\n- BFS for unweighted graphs\n- [[Dijkstra\'s algorithm]] for non-negative weights\n- Bellman–Ford handles negative edges\n\nPractised these with [[Matti Meikäläinen]].' });
  make({
    type: 'note',
    title: 'Lecture 9: amortised analysis',
    parentId: dsa.id,
    tags: ['dsa', 'lecture'],
    body:
      'Amortised analysis looks at the average cost of an operation over a whole sequence, not the worst single step.\n\n' +
      '## Dynamic arrays\nAppending is usually O(1), but a full array doubles its capacity and copies every element. ' +
      'The copies are rare: after a resize to capacity 2n, the next n appends are cheap, so the total work for n appends is O(n) ' +
      'and each append costs O(1) amortised.\n\n' +
      '## Three ways to show it\n- Aggregate method: add up the cost of the whole sequence and divide.\n' +
      '- Accounting method: overcharge cheap operations and save the credit for the expensive ones.\n' +
      '- Potential method: define a potential function and show that it never goes negative.\n\n' +
      'The same idea explains why union–find with path compression is so fast in practice, and it comes back in the ' +
      '[[Graph algorithms cheat sheet]] for Dijkstra with a binary heap. Open question for the exercise session: ' +
      'is the potential method always the easiest of the three? Ask [[Matti Meikäläinen]] before the exam.',
  });
  make({ type: 'note', title: 'Nielsenin heuristiikat', parentId: ui.id, tags: ['käytettävyys'], body: '1. Järjestelmän tilan näkyvyys\n2. Vastaavuus järjestelmän ja todellisen maailman välillä\n3. Käyttäjän kontrolli ja vapaus\n4. Yhdenmukaisuus ja standardit\n5. Virheiden ehkäisy\n\nKysy [[Liisa Virtanen]] harjoitustyön arvioinnista.' });
  make({ type: 'note', title: 'Meeting with Matti', tags: ['meeting'], body: `Talked about [[Summer internship applications]] and splitting the DSA exam prep.\n\nAction: share the [[Graph algorithms cheat sheet]].` });
  make({ type: 'note', title: 'Ideas for this app', tags: ['ideas'], body: '- Flashcards from notes?\n- Show exam countdown on the Today page\n- Link lecture notes to the lecture event automatically' });

  // ── Personal events and routines ──────────────────────────────────
  make({ type: 'event', title: 'Dentist', start: at(3, '08:30'), end: at(3, '09:15'), reminders: [60], props: { location: 'Hammaslääkäri, Kalevankatu' } });
  make({ type: 'event', title: 'Study club sitsit', start: at(4, '18:00'), end: at(4, '23:00'), tags: ['social'] });
  make({ type: 'event', title: 'Gym', start: `${onOrAfter(d(-14), 2)}T17:00`, end: `${onOrAfter(d(-14), 2)}T18:00`, rrule: 'FREQ=WEEKLY;BYDAY=TU,TH' });
  make({ type: 'event', title: "Mom's birthday", start: d(12), end: d(12), rrule: 'FREQ=YEARLY' });
  make({ type: 'task', title: 'Water the plants', due: d(1), rrule: 'FREQ=WEEKLY', tags: ['home'] });
  make({ type: 'event', title: 'Coffee with Aino', start: at(1, '15:00'), end: at(1, '16:00'), reminders: [15], props: { location: 'Café Regatta' } });
  make({ type: 'event', title: 'Ski trip to Levi', start: d(18), end: d(20), tags: ['travel'], body: 'Night train on Friday. Pack the thermos.' });
  make({
    type: 'task',
    title: 'Weekly review',
    due: `${onOrAfter(d(1), 7)}T18:00`,
    rrule: 'FREQ=WEEKLY;BYDAY=SU',
    reminders: [30],
    body: 'Empty the inbox, check stale tasks, look at next week.',
  });
  make({ type: 'task', title: 'Return library books', due: d(-3), priority: 2, tags: ['errand'] });
  make({ type: 'task', title: 'Pay the electricity bill', due: d(6), tags: ['money'] });
  make({ type: 'task', title: 'Clean out old notes', status: 'todo', priority: 0, createdAt: `${d(-40)}T09:00:00.000Z`, updatedAt: `${d(-40)}T09:00:00.000Z` });
  make({ type: 'task', title: 'Hear back from Liisa about the prototype grading', status: 'waiting', parentId: ui.id, createdAt: `${d(-9)}T12:00:00.000Z`, updatedAt: `${d(-9)}T12:00:00.000Z` });
  make({ type: 'project', title: 'Learn Swedish basics', status: 'active', body: 'Enough to order coffee in Stockholm. Duolingo or the language centre course?' });

  // ── Inbox and journal ─────────────────────────────────────────────
  store.capture('Look into Anki for exam flashcards');
  store.capture('Buy a birthday gift for mom #personal');
  store.capture('Kysy Liisalta: onko harjoitustyön palautus perjantai vai sunnuntai?');

  make({ type: 'journal', start: d(-2), body: 'Long lecture day. Finally understood amortised analysis.' });
  make({ type: 'journal', start: d(-1), body: 'Went through the [[Graph algorithms cheat sheet]] with Matti. Need to start the cover letter soon.' });
  store.ensureJournal(today);

  return { items: store.all().length };
}
