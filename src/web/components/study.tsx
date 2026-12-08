// Study periods and courses on item pages: period dates, the kind of a course
// event (lecture, exam…), the course panel with exams and timetable, the
// period panel, the exam dialog and the exam countdown on the Today page.
import { useMemo, useState, type CSSProperties } from 'react';
import { childrenIndex, COURSE_EVENT_KINDS, courseSummary, credits, eventKind, upcomingExams } from '../../core/study.ts';
import { addMinutesLocal } from '../../core/time.ts';
import type { Item } from '../../core/types.ts';
import { useI18n, type I18n, type MessageKey } from '../app/i18n.ts';
import { itemPath, navigate } from '../app/router.ts';
import { store, useStore } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import { dayLabel, timeLabel } from '../lib/format.ts';
import { describeRRule } from '../lib/recurrence-text.ts';
import { DateInput } from './DateInput.tsx';
import { Icon } from './Icon.tsx';
import { Modal } from './ui.tsx';
import { TodayChip } from '../views/TodayView.tsx';
import { PALETTE } from '../lib/colors.ts';

/** A course's colour (props.color, the same palette as the calendar). */
export function courseColor(course: Item | undefined): string {
  const name = course?.props.color;
  return typeof name === 'string' && PALETTE[name] ? PALETTE[name] : 'var(--accent)';
}

export function countdown(days: number, t: I18n['t']): string {
  if (days === 0) return t('study.today');
  if (days === 1) return t('study.tomorrow');
  return t('study.inDays', { n: days });
}

function when(item: Item, lang: 'en' | 'fi', today: string): string {
  if (!item.start) return '';
  return `${dayLabel(item.start, lang, today)}${item.start.length > 10 ? ` ${timeLabel(item.start, lang)}` : ''}`;
}

/** Period page: its first and last day. */
export function PeriodFields({ item }: { item: Item }) {
  const { t } = useI18n();
  const setStart = (start: string | null) =>
    store.update(item.id, start ? { start, end: !item.end || item.end < start ? start : item.end } : { start: null, end: null });
  return (
    <div className="prop">
      <span className="prop-label">{t('study.dates')}</span>
      <span className="prop-value when">
        <DateInput value={item.start} allowTime={false} onChange={setStart} />
        {item.start && (
          <>
            <span className="muted">–</span>
            <DateInput value={item.end} allowTime={false} base={item.start} placeholder={t('event.end')} onChange={(end) => store.update(item.id, { end })} />
          </>
        )}
      </span>
    </div>
  );
}

/** Event page, for events that belong to a course: lecture, exercise session, exam or other. */
export function CourseEventKindField({ item }: { item: Item }) {
  const s = useStore();
  const { t } = useI18n();
  if (s.get(item.parentId)?.type !== 'course') return null;
  return (
    <div className="prop">
      <span className="prop-label">{t('study.kind')}</span>
      <span className="prop-value">
        <select
          className="inline-select"
          value={eventKind(item) ?? ''}
          onChange={(e) => {
            const { kind: _old, ...rest } = item.props;
            store.update(item.id, { props: e.target.value ? { ...rest, kind: e.target.value } : rest });
          }}
        >
          <option value="">–</option>
          {COURSE_EVENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`study.kind.${k}` as MessageKey)}
            </option>
          ))}
        </select>
      </span>
    </div>
  );
}

/** Course page: exams, timetable and progress, with a button to add an exam. */
export function CoursePanel({ item }: { item: Item }) {
  const s = useStore();
  const { t, lang } = useI18n();
  const today = s.today();
  const summary = useMemo(() => courseSummary(item, childrenIndex(s.items.values()), today), [s.version, item.id, today]);
  const [adding, setAdding] = useState(false);
  const period = s.get(item.parentId);
  return (
    <section className="panel course-panel">
      <h3>
        <Icon name="cap" size={14} /> {t('study.exams')}
        <span className="spacer" />
        {period?.type === 'period' && (
          <a className="muted small" href={`#/study/${encodeURIComponent(period.id)}`}>
            {period.title} →
          </a>
        )}
      </h3>
      <ul className="rows compact">
        {summary.exams.map((exam) => (
          <li key={exam.id} className="row" onClick={() => navigate(itemPath(exam.id))}>
            <Icon name="cap" className="row-icon" />
            <div className="row-main">
              <div className="row-title">{exam.title}</div>
              <div className="row-meta">
                {when(exam, lang, today)}
                {typeof exam.props.location === 'string' && exam.props.location ? ` · ${exam.props.location}` : ''}
              </div>
            </div>
            <span className="countdown">{countdown(Math.round((Date.parse(exam.start!.slice(0, 10)) - Date.parse(today)) / 86_400_000), t)}</span>
          </li>
        ))}
      </ul>
      {summary.exams.length === 0 && <p className="muted small">{t('study.noExam')}</p>}
      <button className="button ghost small" onClick={() => setAdding(true)}>
        <Icon name="plus" size={13} /> {t('study.addExam')}
      </button>

      {summary.timetable.length > 0 && (
        <>
          <h3 className="sub">
            <Icon name="clock" size={14} /> {t('study.timetable')}
          </h3>
          <ul className="timetable">
            {summary.timetable.map((ev) => (
              <li key={ev.id}>
                <a href={`#${itemPath(ev.id)}`}>{ev.title}</a>
                <span className="muted">
                  {' · '}
                  {describeRRule(ev.rrule!, lang, ev.start)}
                  {ev.start && ev.start.length > 10 ? `, ${timeLabel(ev.start, lang)}${ev.end && ev.end.length > 10 ? `–${timeLabel(ev.end, lang)}` : ''}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {adding && <ExamDialog course={item} onClose={() => setAdding(false)} />}
    </section>
  );
}

/** Period page: its courses and credits, with a link to the overview. */
export function PeriodPanel({ item }: { item: Item }) {
  const s = useStore();
  const { t } = useI18n();
  const courses = s.childrenOf(item.id).filter((c) => c.type === 'course');
  const total = courses.reduce((sum, c) => sum + credits(c), 0);
  return (
    <section className="panel">
      <h3>
        <Icon name="cap" size={14} /> {t('study.inPeriod')}
        <span className="spacer" />
        <a className="muted small" href={`#/study/${encodeURIComponent(item.id)}`}>
          {t('study.overview')} →
        </a>
      </h3>
      <ul className="rows compact">
        {courses.map((c) => (
          <li key={c.id} className="row" onClick={() => navigate(itemPath(c.id))}>
            <span className="course-dot" style={{ '--c': courseColor(c) } as CSSProperties} />
            <div className="row-main">
              <div className="row-title">{c.title}</div>
            </div>
            {credits(c) > 0 && <span className="muted small">{t('study.cr', { n: credits(c) })}</span>}
          </li>
        ))}
      </ul>
      {courses.length === 0 && <p className="muted small">{t('study.noCourses')}</p>}
      {total > 0 && <p className="muted small">{t('study.total', { n: total })}</p>}
      <button className="button ghost small" onClick={() => newCourse(item, t)}>
        <Icon name="plus" size={13} /> {t('study.newCourse')}
      </button>
    </section>
  );
}

export function newCourse(period: Item | undefined, t: I18n['t']): void {
  const course = store.create({ type: 'course', title: t('item.untitled'), parentId: period?.id ?? null });
  navigate(itemPath(course.id));
}

export function newPeriod(t: I18n['t']): void {
  const start = store.today();
  const end = new Date(Date.parse(`${start}T12:00:00Z`) + 7 * 7 * 86_400_000 + 4 * 86_400_000).toISOString().slice(0, 10);
  const period = store.create({ type: 'period', title: t('study.newPeriodTitle'), start, end });
  navigate(itemPath(period.id));
}

/** A small dialog: an exam for a course, with date, time and length. */
export function ExamDialog({ course, onClose }: { course: Item; onClose: () => void }) {
  const s = useStore();
  const { t } = useI18n();
  const [title, setTitle] = useState(t('study.examTitle', { course: course.title }));
  const [start, setStart] = useState<string | null>(null);
  const [hours, setHours] = useState(3);
  const save = () => {
    if (!start || !title.trim()) return;
    const from = start.length > 10 ? start : `${start}T09:00`;
    store.create({
      type: 'event',
      title: title.trim(),
      start: from,
      end: addMinutesLocal(from, hours * 60, s.tz),
      parentId: course.id,
      reminders: [1440],
      props: { kind: 'exam' },
    });
    toast(t('study.examAdded'));
    onClose();
  };
  return (
    <Modal onClose={onClose} label={t('study.examDialog')}>
      <form
        className="modal-body exam-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h2>{t('study.examDialog')}</h2>
        <label className="field">
          <span>{t('study.examName')}</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('study.examWhen')}</span>
          <DateInput value={start} onChange={setStart} autoFocus placeholder={t('study.examWhenHint')} />
        </label>
        <div className="field">
          <span>{t('study.examLength')}</span>
          <div className="segmented small">
            {[2, 3, 4].map((h) => (
              <button type="button" key={h} className={hours === h ? 'active' : ''} onClick={() => setHours(h)}>
                {t('study.hours', { n: h })}
              </button>
            ))}
          </div>
        </div>
        <div className="dialog-actions">
          <button type="button" className="button ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="button" disabled={!start || !title.trim()}>
            {t('study.save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Today page: exams in the next `within` days, with a countdown. */
export function ExamCountdown({ within = 21 }: { within?: number }) {
  const s = useStore();
  const { t, lang } = useI18n();
  const today = s.today();
  const exams = useMemo(() => upcomingExams(s.items.values(), today, within), [s.version, today, within]);
  if (exams.length === 0) return null;
  return (
    <section className="panel exams-soon">
      <h3>
        <Icon name="cap" size={14} /> {t('study.examsSoon')}
      </h3>
      <ul className="rows compact">
        {exams.map(({ exam, course, inDays }) => (
          <li key={exam.id} className="row" onClick={() => navigate(itemPath(exam.id))}>
            <span className="course-dot" style={{ '--c': courseColor(course ?? undefined) } as CSSProperties} />
            <div className="row-main">
              <div className="row-title">{exam.title}</div>
              <div className="row-meta">
                {when(exam, lang, today)}
                {course ? ` · ${course.title}` : ''}
              </div>
            </div>
            <span className={`countdown${inDays <= 3 ? ' soon' : ''}`}>{countdown(inDays, t)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Today page top line: the next exam in 4–21 days ("DSA exam: in 6 days").
 * Closer exams get the full card (ExamCountdown within 3) instead.
 */
export function ExamChip({ cardDays = 3 }: { cardDays?: number }) {
  const s = useStore();
  const { t } = useI18n();
  const today = s.today();
  const exams = useMemo(() => upcomingExams(s.items.values(), today, 21).filter((e) => e.inDays > cardDays), [s.version, today, cardDays]);
  const first = exams[0];
  if (!first) return null;
  const more = exams.length - 1;
  return (
    <TodayChip
      icon="cap"
      tone={first.inDays <= 7 ? 'accent' : undefined}
      href={`#${itemPath(first.exam.id)}`}
      title={exams.map((e) => `${e.exam.title}: ${countdown(e.inDays, t)}`).join('\n')}
    >
      {t('today.chip.exam', { title: first.exam.title, when: countdown(first.inDays, t) })}
      {more > 0 && ` +${more}`}
    </TodayChip>
  );
}

