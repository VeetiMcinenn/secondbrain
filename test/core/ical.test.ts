import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { foldLine, icsTime, icsToItems, itemsToIcs, parseDuration, parseIcs, vtimezone } from '../../src/core/ical.ts';
import { buildItem } from '../../src/core/items.ts';
import type { Item, ItemInput } from '../../src/core/types.ts';

const TZ = 'Europe/Helsinki';
const ics = (...lines: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...lines, 'END:VCALENDAR'].join('\r\n');
let n = 0;
const make = (input: ItemInput): Item => buildItem(input, `01kn${String(n++).padStart(22, '0')}`, '2026-12-01T10:00:00.000Z');

describe('iCalendar import', () => {
  it('unfolds lines, reads parameters and unescapes text', () => {
    const [cal] = parseIcs('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Long ti\r\n tle\r\nDESCRIPTION;LANGUAGE="fi;x":Rivi 1\\nRivi 2\\, ja \\; muuta\r\nEND:VEVENT\r\nEND:VCALENDAR');
    const event = cal.children[0];
    assert.equal(event.props[0].value, 'Long title');
    assert.equal(event.props[1].params.LANGUAGE, 'fi;x');
    const { items } = icsToItems(ics('BEGIN:VEVENT', 'UID:a', 'SUMMARY:Kahvi', 'DESCRIPTION:Rivi 1\\nRivi 2\\, ja \\; muuta', 'DTSTART:20261208T130000Z', 'END:VEVENT'), TZ);
    assert.equal(items[0].body, 'Rivi 1\nRivi 2, ja ; muuta');
  });

  it('converts time zones to the home zone', () => {
    assert.equal(icsTime('20261208T130000Z', {}, TZ), '2026-12-08T15:00');
    assert.equal(icsTime('20260708T130000Z', {}, TZ), '2026-07-08T16:00');
    assert.equal(icsTime('20261208T100000', { TZID: 'America/New_York' }, TZ), '2026-12-08T17:00');
    assert.equal(icsTime('20261208T101500', { TZID: 'FLE Standard Time' }, TZ), '2026-12-08T10:15');
    assert.equal(icsTime('20261208T101500', { TZID: '/mozilla.org/20050126_1/Europe/Helsinki' }, TZ), '2026-12-08T10:15');
    assert.equal(icsTime('20261208T101500', {}, TZ), '2026-12-08T10:15');
    assert.equal(icsTime('20261208', { VALUE: 'DATE' }, TZ), '2026-12-08');
    const warnings: string[] = [];
    assert.equal(icsTime('20261208T101500', { TZID: 'Mars/Olympus' }, TZ, (w) => warnings.push(w)), '2026-12-08T10:15');
    assert.equal(warnings.length, 1);
  });

  it('skips events on impossible dates or times, with a warning', () => {
    for (const dtstart of ['DTSTART;VALUE=DATE:20260230', 'DTSTART:20260115T250000', 'DTSTART:20260115T106000Z']) {
      const { items, warnings } = icsToItems(ics('BEGIN:VEVENT', 'UID:x', 'SUMMARY:Odd', dtstart, 'END:VEVENT'), TZ);
      assert.deepEqual(items, [], dtstart);
      assert.ok(warnings.some((w) => w.includes('is not a real date')), dtstart);
    }
    assert.equal(icsTime('20260230', { VALUE: 'DATE' }, TZ), null);
    assert.equal(icsTime('20260228T235959', {}, TZ), '2026-02-28T23:59');
  });

  it('reads durations', () => {
    assert.equal(parseDuration('PT1H30M'), 90);
    assert.equal(parseDuration('-PT15M'), -15);
    assert.equal(parseDuration('P1DT2H'), 1560);
    assert.equal(parseDuration('P1W'), 10080);
    assert.equal(parseDuration('P'), null);
  });

  it('imports events: all-day, duration, repeat rules, exceptions, moved occurrences and reminders', () => {
    const { items, warnings, skipped } = icsToItems(
      ics(
        'BEGIN:VEVENT', 'UID:trip', 'SUMMARY:Ski trip', 'DTSTART;VALUE=DATE:20261225', 'DTEND;VALUE=DATE:20261228', 'CATEGORIES:travel,winter', 'END:VEVENT',
        'BEGIN:VEVENT', 'UID:talk', 'SUMMARY:Talk', 'DTSTART;TZID=Europe/Helsinki:20261209T140000', 'DURATION:PT45M', 'LOCATION:Sali 1\\, Exactum', 'END:VEVENT',
        'BEGIN:VEVENT', 'UID:lecture', 'SUMMARY:Lecture', 'DTSTART;TZID=Europe/Helsinki:20261102T101500', 'DTEND;TZID=Europe/Helsinki:20261102T120000',
        'RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261214T235959Z', 'EXDATE;TZID=Europe/Helsinki:20261116T101500',
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', 'END:VALARM', 'END:VEVENT',
        'BEGIN:VEVENT', 'UID:lecture', 'RECURRENCE-ID;TZID=Europe/Helsinki:20261123T101500', 'SUMMARY:Lecture (moved)', 'DTSTART;TZID=Europe/Helsinki:20261124T121500', 'DTEND;TZID=Europe/Helsinki:20261124T140000', 'END:VEVENT',
        'BEGIN:VEVENT', 'UID:gone', 'SUMMARY:Cancelled', 'STATUS:CANCELLED', 'DTSTART:20261210T100000Z', 'END:VEVENT',
        'BEGIN:VEVENT', 'UID:odd', 'SUMMARY:Odd rule', 'DTSTART:20261210T100000Z', 'RRULE:FREQ=HOURLY', 'END:VEVENT',
      ),
      TZ,
    );
    assert.equal(skipped, 1);
    const byTitle = new Map(items.map((i) => [i.title, i]));
    assert.deepEqual([byTitle.get('Ski trip')!.start, byTitle.get('Ski trip')!.end, byTitle.get('Ski trip')!.tags], ['2026-12-25', '2026-12-27', ['travel', 'winter']]);
    assert.deepEqual([byTitle.get('Talk')!.start, byTitle.get('Talk')!.end, byTitle.get('Talk')!.props?.location], ['2026-12-09T14:00', '2026-12-09T14:45', 'Sali 1, Exactum']);
    const lecture = byTitle.get('Lecture')!;
    assert.equal(lecture.rrule, 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20261214T235959Z');
    assert.deepEqual(lecture.exdates, ['2026-11-16T10:15', '2026-11-23T10:15']);
    assert.deepEqual(lecture.reminders, [15]);
    const moved = byTitle.get('Lecture (moved)')!;
    assert.deepEqual([moved.start, moved.rrule, moved.props?.icalUid], ['2026-11-24T12:15', null, 'lecture#2026-11-23T10:15']);
    assert.equal(byTitle.get('Odd rule')!.rrule, null);
    assert.ok(warnings.some((w) => w.startsWith('Odd rule: repeat rule not supported')));
  });

  it('imports tasks with status, priority and due dates', () => {
    const { items } = icsToItems(
      ics(
        'BEGIN:VTODO', 'UID:t1', 'SUMMARY:Return books', 'DUE;VALUE=DATE:20261211', 'PRIORITY:1', 'STATUS:NEEDS-ACTION', 'END:VTODO',
        'BEGIN:VTODO', 'UID:t2', 'SUMMARY:Pay rent', 'DUE:20261201T100000Z', 'STATUS:COMPLETED', 'COMPLETED:20261130T180000Z', 'END:VTODO',
      ),
      TZ,
    );
    assert.deepEqual(items.map((i) => [i.title, i.due, i.status, i.priority]), [
      ['Return books', '2026-12-11', 'todo', 3],
      ['Pay rent', '2026-12-01T12:00', 'done', 0],
    ]);
    assert.equal(items[1].completedAt, '2026-11-30T18:00:00.000Z');
  });
});

describe('iCalendar export', () => {
  it('folds long lines by bytes without splitting characters', () => {
    const line = `SUMMARY:${'ä'.repeat(60)}`;
    const folded = foldLine(line);
    for (const part of folded.split('\r\n')) assert.ok(new TextEncoder().encode(part).length <= 75, part);
    assert.equal(folded.replace(/\r\n /g, ''), line);
  });

  it('writes Helsinki time with a VTIMEZONE, all-day ends, UTC UNTIL and reminders', () => {
    const text = itemsToIcs(
      [
        make({ type: 'event', title: 'Lecture; DSA', start: '2026-11-02T10:15', end: '2026-11-02T12:00', rrule: 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20261214', exdates: ['2026-11-16T10:15'], reminders: [15], props: { location: 'A1' } }),
        make({ type: 'event', title: 'Trip', start: '2026-12-25', end: '2026-12-27', reminders: [1440] }),
        make({ type: 'task', title: 'Report', due: '2026-12-11T16:00', priority: 3 }),
        make({ type: 'note', title: 'Not exported' }),
      ],
      TZ,
    );
    assert.ok(text.startsWith('BEGIN:VCALENDAR\r\n'));
    assert.ok(text.includes('TZID:Europe/Helsinki\r\nBEGIN:DAYLIGHT\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0300\r\nDTSTART:19700329T030000'));
    assert.ok(text.includes('DTSTART;TZID=Europe/Helsinki:20261102T101500'));
    assert.ok(text.includes('RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261214T215900Z'));
    assert.ok(text.includes('EXDATE;TZID=Europe/Helsinki:20261116T101500'));
    assert.ok(text.includes('SUMMARY:Lecture\\; DSA'));
    assert.ok(text.includes('DTSTART;VALUE=DATE:20261225\r\nDTEND;VALUE=DATE:20261228'));
    assert.ok(text.includes('TRIGGER:-PT15M'));
    assert.ok(text.includes('TRIGGER:-PT900M'), 'the day before at 9:00 = 15 h before midnight');
    assert.ok(text.includes('BEGIN:VTODO') && text.includes('DUE;TZID=Europe/Helsinki:20261211T160000') && text.includes('PRIORITY:1'));
    assert.ok(!text.includes('Not exported'));
    assert.deepEqual(vtimezone('UTC'), []);
  });

  it('round-trips through import', () => {
    const original = [
      make({ type: 'event', title: 'Gym, again', start: '2026-03-24T17:00', end: '2026-03-24T18:00', rrule: 'FREQ=WEEKLY;BYDAY=TU,TH', exdates: ['2026-03-31T17:00'], reminders: [30], tags: ['sport'], body: 'Line 1\nLine 2' }),
      make({ type: 'event', title: 'Holiday', start: '2026-07-01', end: '2026-07-14' }),
      make({ type: 'task', title: 'Essay', due: '2026-12-11', status: 'doing', priority: 2 }),
    ];
    const { items } = icsToItems(itemsToIcs(original, TZ), TZ);
    assert.deepEqual(
      items.map((i) => [i.type, i.title, i.start ?? i.due, i.end ?? null, i.rrule ?? null, i.exdates ?? [], i.reminders, i.tags, i.body, i.status ?? null]),
      [
        ['event', 'Gym, again', '2026-03-24T17:00', '2026-03-24T18:00', 'FREQ=WEEKLY;BYDAY=TU,TH', ['2026-03-31T17:00'], [30], ['sport'], 'Line 1\nLine 2', null],
        ['event', 'Holiday', '2026-07-01', '2026-07-14', null, [], [], [], '', null],
        ['task', 'Essay', '2026-12-11', null, null, [], [], [], '', 'doing'],
      ],
    );
    assert.equal(items[0].props?.icalUid, `${original[0].id}@secondbrain`);
  });
});
