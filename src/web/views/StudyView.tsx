// Study: the period overview. The current period (or any other) with its
// progress, credits, a card per course (progress, next deadline, exam,
// timetable) and the deadlines and exams to come, week by week.
import { useMemo, useState, type CSSProperties } from 'react';
import { credits, currentPeriod, periodOverview, type CourseSummary } from '../../core/study.ts';
import { addDays } from '../../core/time.ts';
import type { Item } from '../../core/types.ts';
import { useI18n } from '../app/i18n.ts';
import { isPlainKey, useKeydown } from '../app/keys.ts';
import { itemPath, navigate, type Route } from '../app/router.ts';
import { useStore } from '../app/store.ts';
import { Icon } from '../components/Icon.tsx';
import { statusLabel } from '../components/ItemView.tsx';
import { countdown, courseColor, ExamDialog, newCourse, newPeriod } from '../components/study.tsx';
import { DueText, QuickAddTask, TaskCheckbox } from '../components/tasks.tsx';
import { EmptyState } from '../components/ui.tsx';
import { dayLabel, numericDate, timeLabel, weekdayName } from '../lib/format.ts';

function CourseCard({ summary, today }: { summary: CourseSummary; today: string }) {
  const { t, lang } = useI18n();
  const [adding, setAdding] = useState(false);
  const [exam, setExam] = useState(false);
  const { course } = summary;
  const code = typeof course.props.code === 'string' ? course.props.code : '';
  const grade = course.props.grade;
  const nextExam = summary.exams[0];
  const daysTo = (date: string) => Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  return (
    <li className={`course-card${course.status === 'done' ? ' finished' : ''}`} style={{ '--c': courseColor(course) } as CSSProperties}>
      <div className="course-head">
        <a className="course-title" href={`#${itemPath(course.id)}`}>
          {course.title}
        </a>
        {course.status && course.status !== 'active' && <span className="status-chip">{statusLabel(course.status, lang)}</span>}
      </div>
      <div className="muted small">
        {[code, summary.credits ? t('study.cr', { n: summary.credits }) : '', grade !== undefined && grade !== '' ? `${t('item.props.grade')} ${String(grade)}` : '']
          .filter(Boolean)
          .join(' · ')}
      </div>
      {summary.total > 0 && (
        <div className="course-progress" title={t('study.progress', { done: summary.done, total: summary.total })}>
          <div className="bar">
            <div style={{ width: `${(summary.done / summary.total) * 100}%` }} />
          </div>
          <span className="muted small">
            {summary.done}/{summary.total}
          </span>
        </div>
      )}
      <ul className="course-facts">
        {summary.overdue.length > 0 && (
          <li className="danger">
            <Icon name="flag" size={13} /> {t('study.overdue', { n: summary.overdue.length })}
          </li>
        )}
        {summary.next && (
          <li>
            <Icon name="task" size={13} /> <a href={`#${itemPath(summary.next.id)}`}>{summary.next.title}</a>{' '}
            <DueText due={summary.next.due!} />
          </li>
        )}
        {nextExam ? (
          <li>
            <Icon name="cap" size={13} /> <a href={`#${itemPath(nextExam.id)}`}>{nextExam.title}</a>{' '}
            <span className="muted">
              {dayLabel(nextExam.start!, lang, today)}
              {nextExam.start!.length > 10 ? ` ${timeLabel(nextExam.start!, lang)}` : ''}
            </span>{' '}
            <span className="countdown">{countdown(daysTo(nextExam.start!.slice(0, 10)), t)}</span>
          </li>
        ) : (
          course.status !== 'done' && (
            <li className="muted">
              <Icon name="cap" size={13} /> {t('study.noExam')}
            </li>
          )
        )}
        {summary.timetable.length > 0 && (
          <li className="muted">
            <Icon name="clock" size={13} />{' '}
            {summary.timetable
              .map((ev) => `${weekdayName(ev.start!.slice(0, 10), lang)}${ev.start!.length > 10 ? ` ${timeLabel(ev.start!, lang)}` : ''}`)
              .join(', ')}
          </li>
        )}
      </ul>
      {course.status !== 'done' && (
        <div className="course-actions">
          <button className="button ghost small" onClick={() => setAdding((v) => !v)}>
            <Icon name="plus" size={13} /> {t('study.addTask')}
          </button>
          <button className="button ghost small" onClick={() => setExam(true)}>
            <Icon name="plus" size={13} /> {t('study.addExam')}
          </button>
        </div>
      )}
      {adding && <QuickAddTask defaults={{ parentId: course.id }} placeholder={t('study.taskPlaceholder')} autoFocus />}
      {exam && <ExamDialog course={course} onClose={() => setExam(false)} />}
    </li>
  );
}

export function StudyView({ route }: { route: Route }) {
  const s = useStore();
  const { t, lang } = useI18n();
  const today = s.today();
  const periods = useMemo(
    () => s.list((i) => i.type === 'period' && !!i.start).sort((a, b) => (a.start! < b.start! ? -1 : 1)),
    [s.version],
  );
  const chosen: Item | null = (route.parts[1] ? s.get(route.parts[1]) : undefined) ?? currentPeriod(periods, today);
  const overview = useMemo(() => (chosen ? periodOverview(chosen, s.items.values(), today) : null), [s.version, chosen?.id, today]);
  const at = chosen ? periods.findIndex((p) => p.id === chosen.id) : -1;
  const go = (p: Item | undefined) => p && navigate(`/study/${encodeURIComponent(p.id)}`, true);

  useKeydown((e) => {
    if (!isPlainKey(e)) return;
    if (e.key === 'ArrowLeft' && at > 0) {
      e.preventDefault();
      go(periods[at - 1]);
    } else if (e.key === 'ArrowRight' && at >= 0 && at < periods.length - 1) {
      e.preventDefault();
      go(periods[at + 1]);
    }
  });

  if (!chosen || !overview) {
    return (
      <div className="view">
        <header className="view-header">
          <h1>{t('nav.study')}</h1>
        </header>
        <EmptyState icon="cap">{t('study.empty')}</EmptyState>
        <button className="button" onClick={() => newPeriod(t)}>
          <Icon name="plus" size={15} /> {t('study.addPeriod')}
        </button>
      </div>
    );
  }

  const { progress } = overview;
  const status =
    progress.state === 'during'
      ? `${t('study.week', { week: progress.week, weeks: progress.weeks })} · ${t('study.daysLeft', { n: progress.daysLeft })}`
      : progress.state === 'before'
        ? t('study.startsIn', { n: progress.daysLeft })
        : t('study.ended');

  return (
    <div className="view study-view">
      <header className="view-header">
        <h1>
          <a href={`#${itemPath(chosen.id)}`} className="plain">
            {chosen.title}
          </a>
        </h1>
        <span className="subtitle">
          {numericDate(chosen.start!)}–{numericDate(chosen.end ?? chosen.start!)}
        </span>
        <span className="spacer" />
        <div className="segmented small period-nav">
          <button disabled={at <= 0} onClick={() => go(periods[at - 1])} aria-label={t('study.prev')} title={`${t('study.prev')} (←)`}>
            <Icon name="left" size={14} />
          </button>
          <button disabled={at < 0 || at >= periods.length - 1} onClick={() => go(periods[at + 1])} aria-label={t('study.next')} title={`${t('study.next')} (→)`}>
            <Icon name="right" size={14} />
          </button>
        </div>
      </header>

      <div className="period-status">
        <div className="bar big" aria-hidden="true">
          <div style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
        </div>
        <span>{status}</span>
        <span className="muted">
          {' · '}
          {t('study.credits', { total: overview.credits.total, done: overview.credits.done })}
        </span>
      </div>

      <section>
        <div className="section-head">
          <h2>{t('study.courses')}</h2>
          <button className="button ghost small" onClick={() => newCourse(chosen, t)}>
            <Icon name="plus" size={13} /> {t('study.newCourse')}
          </button>
        </div>
        {overview.courses.length === 0 ? (
          <p className="muted">{t('study.noCourses')}</p>
        ) : (
          <ul className="course-grid">
            {overview.courses.map((summary) => (
              <CourseCard key={summary.course.id} summary={summary} today={today} />
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="section-head">
          <h2>{t('study.deadlines')}</h2>
        </div>
        {overview.timeline.length === 0 && <p className="muted">{t('study.noDeadlines')}</p>}
        {overview.timeline.map((week) => (
          <div key={week.monday} className="timeline-week">
            <h4>{t('study.weekRange', { week: week.week, from: numericDate(week.monday, today), to: numericDate(addDays(week.monday, 6), today) })}</h4>
            <ul className="rows compact">
              {week.entries.map((entry) => (
                <li key={`${entry.kind}-${entry.item.id}`} className={`row timeline-entry ${entry.kind}`} onClick={(e) => !(e.target as HTMLElement).closest('button, a') && navigate(itemPath(entry.item.id))}>
                  <span className="timeline-date">{dayLabel(entry.date, lang, today)}</span>
                  {entry.kind === 'deadline' ? <TaskCheckbox task={entry.item} /> : <Icon name="cap" size={15} className="row-icon exam-icon" />}
                  <div className="row-main">
                    <div className="row-title">{entry.item.title}</div>
                    <div className="row-meta">
                      <span className="course-dot" style={{ '--c': courseColor(entry.course) } as CSSProperties} /> {entry.course.title}
                      {entry.kind === 'exam' && entry.item.start!.length > 10 ? ` · ${timeLabel(entry.item.start!, lang)}` : ''}
                      {entry.kind === 'deadline' && entry.item.due!.length > 10 ? ` · ${timeLabel(entry.item.due!, lang)}` : ''}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section>
        <div className="section-head">
          <h2>{t('study.allPeriods')}</h2>
          <button className="button ghost small" onClick={() => newPeriod(t)}>
            <Icon name="plus" size={13} /> {t('study.newPeriod')}
          </button>
        </div>
        <table className="periods">
          <tbody>
            {periods.map((p) => {
              const courses = s.childrenOf(p.id).filter((c) => c.type === 'course');
              const total = courses.reduce((sum, c) => sum + credits(c), 0);
              const done = courses.filter((c) => c.status === 'done').reduce((sum, c) => sum + credits(c), 0);
              return (
                <tr key={p.id} className={p.id === chosen.id ? 'current' : ''} onClick={() => go(p)}>
                  <td>{p.title}</td>
                  <td className="muted">
                    {numericDate(p.start!)}–{numericDate(p.end ?? p.start!)}
                  </td>
                  <td className="muted">{t('study.courseCount', { n: courses.length })}</td>
                  <td className="muted">{total > 0 ? t('study.creditsShort', { done, total }) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
