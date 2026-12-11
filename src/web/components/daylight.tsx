// The day as a strip of real daylight (Daylight and Aurora styles): night
// before sunrise and after sunset, with today's events, trips and now on it.
import { useMemo, type CSSProperties } from 'react';
import { msToLocal } from '../../core/time.ts';
import { useNow } from '../app/hooks.ts';
import { useI18n } from '../app/i18n.ts';
import { itemPath } from '../app/router.ts';
import { useStore } from '../app/store.ts';
import { minuteOfDay, stripLayout, type StripInput } from '../lib/daylight.ts';
import { timeLabel } from '../lib/format.ts';
import { durationText } from '../lib/glance.ts';
import { placeForSun } from '../lib/styles.ts';
import { daylightMinutes, HELSINKI, sunTimes } from '../lib/sun.ts';
import { buildTimeline } from '../lib/today.ts';
import { useCalendarEntries } from '../views/CalendarView.tsx';
import { useCachedCommuteDay } from './commute.tsx';

export function DaylightStrip() {
  const s = useStore();
  const { t, lang } = useI18n();
  const now = useNow(60_000);
  const today = s.today();
  const nowLocal = msToLocal(now, s.tz);
  const entries = useCalendarEntries(today, today);
  const commute = useCachedCommuteDay(today);
  const place = placeForSun(s.settings) ?? HELSINKI;
  const sun = useMemo(() => sunTimes(today, place.lat, place.lon), [today, place.lat, place.lon]);
  const riseLocal = sun.rise === null ? null : msToLocal(sun.rise, s.tz);
  const setLocal = sun.set === null ? null : msToLocal(sun.set, s.tz);

  const layout = useMemo(() => {
    const tl = buildTimeline({ entries, trips: commute?.trips ?? [], date: today, nowLocal, free: false, tz: s.tz });
    const items: (StripInput & { href: string | null })[] = [];
    for (const r of tl.rows) {
      if (r.kind === 'entry') {
        items.push({ key: r.key, kind: 'event', start: r.start, end: r.end, label: r.entry.item.title, href: r.entry.external ? null : `#${itemPath(r.entry.item.id)}` });
      } else if (r.kind === 'trip') {
        const leg = r.trip.itinerary?.legs.find((l) => l.line);
        items.push({ key: r.key, kind: 'trip', start: r.start, end: r.end, label: leg?.line ?? '→', href: null });
      }
    }
    const hrefs = new Map(items.map((i) => [i.key, i.href]));
    const sunMin = (local: string | null) => (local && local.slice(0, 10) === today ? minuteOfDay(local, today) : null);
    return { ...stripLayout(items, today, sunMin(riseLocal), sunMin(setLocal), minuteOfDay(nowLocal, today)), hrefs };
  }, [entries, commute, today, nowLocal, riseLocal, setLocal, s.tz]);

  const caption = sun.polar
    ? t(sun.polar === 'night' ? 'today.polarNight' : 'today.polarDay')
    : t('today.daylight', { rise: timeLabel(riseLocal as string, lang), set: timeLabel(setLocal as string, lang), duration: durationText(daylightMinutes(sun), lang) });
  const hours: number[] = [];
  for (let h = layout.from; h <= layout.to; h += layout.to - layout.from > 12 ? 3 : 2) hours.push(h);
  const at = (h: number) => ((h - layout.from) / (layout.to - layout.from)) * 100;
  const skyVars = {
    '--rise': `${layout.rise ?? (sun.polar === 'day' ? -10 : 110)}%`,
    '--set': `${layout.set ?? (sun.polar === 'day' ? 110 : -10)}%`,
    '--lanes': layout.lanes,
  } as CSSProperties;

  return (
    <section className={`daylight-strip${sun.polar ? ` polar-${sun.polar}` : ''}`} aria-label={caption} style={skyVars}>
      <div className="dl-caption">
        <span aria-hidden="true">☀</span> {caption}
      </div>
      <div className="dl-track">
        {hours.map((h, i) => (
          <span key={h} className={`dl-hour${i === 0 ? ' first' : i === hours.length - 1 && at(h) > 97 ? ' last' : ''}`} style={{ left: `${at(h)}%` }}>
            {String(h).padStart(2, '0')}
          </span>
        ))}
        {layout.blocks.map((b) => {
          const style = { left: `${b.left}%`, width: `${b.width}%`, '--lane': b.lane } as CSSProperties;
          const title = `${timeLabel(b.start, lang)}–${timeLabel(b.end, lang)} ${b.label}`;
          const href = layout.hrefs.get(b.key);
          return href ? (
            <a key={b.key} className={`dl-block ${b.kind}`} style={style} href={href} title={title}>
              {b.label}
            </a>
          ) : (
            <span key={b.key} className={`dl-block ${b.kind}`} style={style} title={title}>
              {b.label}
            </span>
          );
        })}
        {layout.now !== null && (
          <span className="dl-now" style={{ left: `${layout.now}%` }}>
            <span>{timeLabel(nowLocal, lang)}</span>
          </span>
        )}
      </div>
    </section>
  );
}
