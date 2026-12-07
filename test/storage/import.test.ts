import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import { openTestStore, type TestStore } from '../helpers.ts';

const CALENDAR = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:lecture-1@uni.example',
  'SUMMARY:Ohjelmistotuotanto',
  'DTSTART;TZID=Europe/Helsinki:20261208T121500',
  'DTEND;TZID=Europe/Helsinki:20261208T140000',
  'RRULE:FREQ=WEEKLY;COUNT=6',
  'LOCATION:Exactum B123',
  'END:VEVENT',
  'BEGIN:VTODO',
  'UID:todo-1@uni.example',
  'SUMMARY:Palauta miniprojekti',
  'DUE;VALUE=DATE:20261218',
  'END:VTODO',
  'END:VCALENDAR',
].join('\r\n');

describe('importing and exporting', () => {
  let t: TestStore;
  beforeEach(() => {
    t = openTestStore();
  });
  afterEach(() => t.cleanup());

  it('imports a calendar once and updates it on the next import', () => {
    assert.deepEqual(t.store.importIcs(CALENDAR), { created: 2, updated: 0, skipped: 0, warnings: [] });
    const moved = CALENDAR.replace('Exactum B123', 'Exactum D123').replace('SUMMARY:Palauta miniprojekti', 'SUMMARY:Palauta miniprojekti (v2)');
    assert.deepEqual(t.store.importIcs(moved), { created: 0, updated: 2, skipped: 0, warnings: [] });
    const items = t.store.all();
    assert.equal(items.length, 2);
    const lecture = items.find((i) => i.type === 'event')!;
    assert.deepEqual([lecture.start, lecture.rrule, lecture.props.location], ['2026-12-08T12:15', 'FREQ=WEEKLY;COUNT=6', 'Exactum D123']);
    assert.equal(items.find((i) => i.type === 'task')!.title, 'Palauta miniprojekti (v2)');
  });

  it('exports what it imported with the same UID', () => {
    t.store.importIcs(CALENDAR);
    const text = t.store.exportIcs();
    assert.ok(text.includes('UID:lecture-1@uni.example'));
    assert.ok(text.includes('SUMMARY:Ohjelmistotuotanto'));
    assert.ok(text.includes('DUE;VALUE=DATE:20261218'));
  });

  it('imports markdown files from another vault into this one', () => {
    const note = t.store.importMarkdownFile('Some/Folder/Kirjaideat.md', '---\ntitle: Kirjaideat 2026\ntags: [lukeminen]\nrating: 5\n---\nLue [[Seitsemän veljestä]] uudestaan.');
    assert.deepEqual([note.type, note.title, note.tags, note.props.rating, note.inbox], ['note', 'Kirjaideat 2026', ['lukeminen'], 5, false]);
    assert.ok(existsSync(join(t.dir, 'vault', 'Notes', 'Kirjaideat 2026.md')));
    assert.deepEqual(t.store.linksFrom(note.id).map((l) => [l.type, l.targetTitle, l.targetId]), [['mention', 'Seitsemän veljestä', null]]);
    const plain = t.store.importMarkdownFile('ostoslista.markdown', '- maito\n- leipä');
    assert.deepEqual([plain.title, plain.body], ['ostoslista', '- maito\n- leipä']);
    const journal = t.store.importMarkdownFile('2026-12-01.md', '---\ntype: journal\n---\nHyvä päivä.');
    assert.deepEqual([journal.type, journal.start], ['journal', '2026-12-01']);
    assert.ok(readFileSync(join(t.dir, 'vault', 'Journal', '2026-12-01.md'), 'utf8').includes('Hyvä päivä.'));
  });

  it('serves the calendar file and accepts uploads over the API', async () => {
    const app = createApp({ store: t.store, port: 4310 });
    const send = (path: string, body: unknown) =>
      app.request(`http://127.0.0.1:4310${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const ics = await send('/api/import/ics', { text: CALENDAR });
    assert.deepEqual(await ics.json(), { created: 2, updated: 0, skipped: 0, warnings: [] });
    assert.equal((await send('/api/import/ics', { text: 'hello' })).status, 400);
    const md = await send('/api/import/markdown', { files: [{ name: 'a.md', text: '# A' }, { name: 'b.md' }] });
    const mdBody = (await md.json()) as { created: number; errors: string[] };
    assert.deepEqual([mdBody.created, mdBody.errors], [1, ['b.md: not a text file']]);
    const res = await app.request('http://127.0.0.1:4310/api/export/calendar.ics');
    assert.equal(res.headers.get('content-type'), 'text/calendar; charset=utf-8');
    assert.match(res.headers.get('content-disposition') ?? '', /second-brain\.ics/);
    assert.match(await res.text(), /^BEGIN:VCALENDAR\r\n/);
  });
});
