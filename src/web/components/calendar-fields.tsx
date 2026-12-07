// Item page fields for dates: when an event happens, how it repeats and when
// to be reminded. Repeat and reminders are shared with tasks.
import { useState } from 'react';
import { parseRRule } from '../../core/recurrence.ts';
import { addDays, addMinutesLocal, diffDays, minutesBetween } from '../../core/time.ts';
import type { Item } from '../../core/types.ts';
import { useI18n } from '../app/i18n.ts';
import { store } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import { describeRRule, recurrencePresets, REMINDER_PRESETS, reminderLabel, splitEnd, withEnd } from '../lib/recurrence-text.ts';
import { DateInput } from './DateInput.tsx';
import { Icon } from './Icon.tsx';
import { TaskFields } from './tasks.tsx';

const timed = (value: string | null): boolean => !!value && value.length > 10;

export function EventFields({ item }: { item: Item }) {
  const { t } = useI18n();
  const allDay = !!item.start && !timed(item.start);

  // Moving the start keeps the length; switching between a date and a time adapts the end.
  const setStart = (start: string | null) => {
    if (!start) return store.update(item.id, { start: null, end: null, rrule: null });
    if (item.start && item.end && timed(start) === timed(item.start) && timed(item.end) === timed(item.start)) {
      const end = timed(start)
        ? addMinutesLocal(start, Math.max(0, minutesBetween(item.start, item.end, store.tz)), store.tz)
        : addDays(start, Math.max(0, diffDays(item.start, item.end)));
      return store.update(item.id, { start, end });
    }
    store.update(item.id, { start, end: timed(start) ? addMinutesLocal(start, 60, store.tz) : start });
  };

  const setEnd = (end: string | null) => {
    // A time typed for a timed event means that time on the start day (or later).
    if (end && timed(item.start) && !timed(end)) end = `${end}${item.start!.slice(10)}`;
    store.update(item.id, { end });
  };

  const toggleAllDay = () => {
    if (!item.start) return;
    if (allDay) {
      const start = `${item.start}T09:00`;
      store.update(item.id, { start, end: addMinutesLocal(start, 60, store.tz) });
    } else store.update(item.id, { start: item.start.slice(0, 10), end: (item.end ?? item.start).slice(0, 10) });
  };

  return (
    <>
      <div className="prop">
        <span className="prop-label">{t('event.when')}</span>
        <span className="prop-value when">
          <DateInput value={item.start} allowTime={!allDay} onChange={setStart} />
          {item.start && (
            <>
              <span className="muted">–</span>
              <DateInput value={item.end} base={item.start.slice(0, 10)} allowTime={!allDay} placeholder={t('event.end')} onChange={setEnd} />
              <label className="check">
                <input type="checkbox" checked={allDay} onChange={toggleAllDay} /> {t('event.allDay')}
              </label>
            </>
          )}
        </span>
      </div>
      <RecurrenceField item={item} anchor={item.start} />
      <ReminderField item={item} anchor={item.start} />
    </>
  );
}

/** Task fields plus repeat and reminders (both relative to the due date). */
export function TaskAndRepeatFields({ item }: { item: Item }) {
  const anchor = item.due ?? item.start;
  return (
    <>
      <TaskFields item={item} />
      <RecurrenceField item={item} anchor={anchor} />
      <ReminderField item={item} anchor={anchor} />
    </>
  );
}

function safeSplit(rrule: string | null): ReturnType<typeof splitEnd> | null {
  if (!rrule) return null;
  try {
    return splitEnd(rrule);
  } catch {
    return null;
  }
}

export function RecurrenceField({ item, anchor }: { item: Item; anchor: string | null }) {
  const { t, lang } = useI18n();
  const [custom, setCustom] = useState<string | null>(null);
  const parts = safeSplit(item.rrule);
  const presets = anchor ? recurrencePresets(anchor, lang) : [];
  const known = !!parts && presets.some((p) => p.value === parts.base);
  const set = (rrule: string | null) => store.update(item.id, { rrule });

  const commitCustom = () => {
    if (custom === null) return;
    const text = custom.trim();
    setCustom(null);
    if (!text) return set(null);
    try {
      parseRRule(text, store.tz);
      set(text.toUpperCase().replace(/^RRULE:/, ''));
    } catch (err) {
      toast(t('rec.invalid', { error: (err as Error).message }), { kind: 'error' });
    }
  };

  const selected = custom !== null ? '__custom' : !item.rrule ? '' : known ? parts!.base : '__current';
  return (
    <div className="prop">
      <span className="prop-label">{t('rec.label')}</span>
      <span className="prop-value repeat">
        <select
          value={selected}
          disabled={!anchor && !item.rrule}
          aria-label={t('rec.label')}
          onChange={(e) => {
            const value = e.target.value;
            if (value === '__custom') return setCustom(item.rrule ?? '');
            setCustom(null);
            if (value === '__current') return;
            set(value ? withEnd(value, parts?.until ?? null, parts?.count ?? null) : null);
          }}
        >
          <option value="">{anchor ? t('rec.none') : t('rec.needsDate')}</option>
          {item.rrule && !known && <option value="__current">{describeRRule(item.rrule, lang, anchor)}</option>}
          {presets.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
          <option value="__custom">{t('rec.custom')}</option>
        </select>
        {custom !== null && (
          <input
            className="prop-input mono"
            autoFocus
            value={custom}
            placeholder="FREQ=MONTHLY;BYDAY=1MO"
            onChange={(e) => setCustom(e.target.value)}
            onBlur={commitCustom}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitCustom();
              else if (e.key === 'Escape') {
                e.stopPropagation();
                setCustom(null);
              }
            }}
          />
        )}
        {item.rrule && parts && custom === null && (
          <>
            <span className="muted small">{t('rec.until')}</span>
            <DateInput
              value={parts.until}
              allowTime={false}
              base={anchor}
              placeholder={parts.count ? `${parts.count}×` : t('rec.forever')}
              onChange={(until) => set(withEnd(parts.base, until, until ? null : parts.count))}
            />
          </>
        )}
      </span>
    </div>
  );
}

export function ReminderField({ item, anchor }: { item: Item; anchor: string | null }) {
  const { t, lang } = useI18n();
  const allDay = !!anchor && anchor.length <= 10;
  const unused = REMINDER_PRESETS.filter((m) => !item.reminders.includes(m));
  const set = (reminders: number[]) => store.update(item.id, { reminders });
  return (
    <div className="prop">
      <span className="prop-label">{t('rem.label')}</span>
      <span className="prop-value reminders">
        {item.reminders.map((m) => (
          <span key={m} className="chip">
            <Icon name="bell" size={12} /> {reminderLabel(m, allDay, lang)}
            <button className="chip-x" aria-label={t('common.remove')} onClick={() => set(item.reminders.filter((x) => x !== m))}>
              <Icon name="x" size={11} />
            </button>
          </span>
        ))}
        <select
          className="add-select"
          value=""
          disabled={!anchor}
          aria-label={t('rem.add')}
          onChange={(e) => e.target.value !== '' && set([...item.reminders, Number(e.target.value)])}
        >
          <option value="">{anchor ? t('rem.add') : t('rem.needsDate')}</option>
          {unused.map((m) => (
            <option key={m} value={m}>
              {reminderLabel(m, allDay, lang)}
            </option>
          ))}
        </select>
      </span>
    </div>
  );
}
