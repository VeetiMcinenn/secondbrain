// Today: the home page. Milestone 2 shows the inbox and recent work; the daily
// planner and daily note join it in later milestones.
import { Fragment } from 'react';
import { useNow } from '../app/hooks.ts';
import { useI18n } from '../app/i18n.ts';
import { useStore } from '../app/store.ts';
import { Icon } from '../components/Icon.tsx';
import { ItemRow } from '../components/ui.tsx';
import { ago, longDate, weekLabel } from '../lib/format.ts';

/** Sections that later milestones add to the Today page. */
export const todaySections: { key: string; render: () => React.ReactNode }[] = [];

/** Shown first, right under the date (the morning briefing). */
export const todayTop: { key: string; render: () => React.ReactNode }[] = [];

export function TodayView() {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow();
  const today = s.today();
  const inbox = s.list((i) => i.inbox).length;
  const recent = s
    .list((i) => !i.inbox && i.type !== 'period')
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(0, 8);

  return (
    <div className="view">
      <header className="view-header">
        <h1>{longDate(today, lang)}</h1>
        <span className="subtitle">{weekLabel(today, lang)}</span>
      </header>

      {todayTop.map((section) => (
        <Fragment key={section.key}>{section.render()}</Fragment>
      ))}

      <a className="card inbox-card" href="#/inbox">
        <Icon name="inbox" size={18} />
        <span className="card-title">{t('today.inbox')}</span>
        <span className="muted">{inbox > 0 ? t('today.inboxCount', { n: inbox }) : t('today.inboxEmpty')}</span>
      </a>

      {todaySections.map((section) => (
        <section key={section.key}>{section.render()}</section>
      ))}

      <section className="panel">
        <h3>{t('today.recent')}</h3>
        <ul className="rows compact">
          {recent.map((item) => (
            <ItemRow key={item.id} item={item} meta={<span>{ago(item.updatedAt, now, lang, today, s.tz)}</span>} />
          ))}
        </ul>
      </section>
    </div>
  );
}
