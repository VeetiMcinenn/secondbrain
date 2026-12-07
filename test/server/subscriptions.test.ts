import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import { displayUrl, feedUrl, Subscriptions } from '../../src/server/subscriptions.ts';
import { openTestStore, type TestStore } from '../helpers.ts';

const FEED = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:ohtu@uni.example',
  'SUMMARY:Ohjelmistotuotanto',
  'DTSTART;TZID=Europe/Helsinki:20261208T121500',
  'DTEND;TZID=Europe/Helsinki:20261208T140000',
  'RRULE:FREQ=WEEKLY;COUNT=3',
  'LOCATION:Exactum B123',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:party@uni.example',
  'SUMMARY:Pikkujoulut',
  'DTSTART;VALUE=DATE:20261211',
  'DTEND;VALUE=DATE:20261212',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe('calendar subscriptions', () => {
  let t: TestStore;
  let served: { status: number; body: string } | Error;
  const requested: string[] = [];
  const fakeFetch = (async (input: string | URL | Request) => {
    requested.push(String(input));
    if (served instanceof Error) throw served;
    return new Response(served.body, { status: served.status });
  }) as typeof fetch;
  let subs: Subscriptions;

  beforeEach(() => {
    t = openTestStore();
    served = { status: 200, body: FEED };
    requested.length = 0;
    subs = new Subscriptions(t.store, { dataDir: t.dir, fetch: fakeFetch });
  });
  afterEach(() => {
    subs.stop();
    t.cleanup();
  });

  it('checks and hides addresses', () => {
    assert.equal(feedUrl('webcal://uni.example/cal.ics?token=s3cret'), 'https://uni.example/cal.ics?token=s3cret');
    assert.throws(() => feedUrl('file:///etc/passwd'), /must start with/);
    assert.throws(() => feedUrl('not a url'), /not a valid address/);
    assert.equal(displayUrl('https://calendar.google.com/calendar/ical/abc/private-XYZ/basic.ics'), 'calendar.google.com/calendar/…');
    assert.equal(displayUrl('https://uni.example/feed.ics'), 'uni.example/feed.ics');
  });

  it('subscribes, expands occurrences in a range and keeps the items untouched', async () => {
    const { subscription, status } = await subs.add({ name: 'Opetus', url: 'webcal://uni.example/feed.ics', color: 'teal' });
    assert.equal(requested[0], 'https://uni.example/feed.ics');
    assert.deepEqual([status.ok, status.events], [true, 2]);
    const occ = subs.occurrences('2026-12-07', '2026-12-20');
    assert.deepEqual(
      occ.map((o) => [o.title, o.start, o.end, o.allDay, o.calendarName, o.color]),
      [
        ['Ohjelmistotuotanto', '2026-12-08T12:15', '2026-12-08T14:00', false, 'Opetus', 'teal'],
        ['Pikkujoulut', '2026-12-11', '2026-12-11', true, 'Opetus', 'teal'],
        ['Ohjelmistotuotanto', '2026-12-15T12:15', '2026-12-15T14:00', false, 'Opetus', 'teal'],
      ],
    );
    assert.equal(occ[0].location, 'Exactum B123');
    assert.equal(t.store.all().length, 0, 'subscriptions are not items');
    subs.update(subscription.id, { enabled: false });
    assert.deepEqual(subs.occurrences('2026-12-07', '2026-12-20'), []);
  });

  it('keeps the last good copy when a fetch fails, also after a restart', async () => {
    const { subscription } = await subs.add({ url: 'https://uni.example/feed.ics' });
    assert.equal(subscription.name, 'uni.example');
    served = new Error('getaddrinfo ENOTFOUND uni.example');
    const status = await subs.refresh(subscription.id);
    assert.deepEqual([status.ok, status.error, status.events], [false, 'getaddrinfo ENOTFOUND uni.example', 2]);
    assert.equal(subs.occurrences('2026-12-07', '2026-12-13').length, 2);
    served = { status: 200, body: '<html>Login</html>' };
    assert.match((await subs.refresh(subscription.id)).error ?? '', /does not return an iCalendar/);

    const restarted = new Subscriptions(t.store, { dataDir: t.dir, fetch: fakeFetch });
    restarted.loadCache();
    assert.equal(restarted.occurrences('2026-12-07', '2026-12-13').length, 2);
    subs.remove(subscription.id);
    assert.equal(existsSync(join(t.dir, 'subscriptions')), true);
    assert.deepEqual(subs.list(), []);
  });

  it('works over the API', async () => {
    const app = createApp({ store: t.store, port: 4310, subscriptions: subs });
    const call = (method: string, path: string, body?: unknown) =>
      app.request(`http://127.0.0.1:4310${path}`, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const added = await call('POST', '/api/subscriptions', { name: 'Opetus', url: 'https://uni.example/feed.ics?token=s3cret' });
    assert.equal(added.status, 201);
    const list = (await added.json()) as { id: string; address: string; status: { events: number } }[];
    assert.deepEqual([list.length, list[0].address, list[0].status.events], [1, 'uni.example/feed.ics/…', 2]);
    assert.ok(!JSON.stringify(list).includes('s3cret'), 'the secret token is not sent back');
    const boot = await (await call('GET', '/api/bootstrap')).text();
    assert.ok(!boot.includes('s3cret') && !boot.includes('"subscriptions"'), 'nor with the settings');
    await call('PATCH', '/api/settings', { subscriptions: [], theme: 'dark' });
    assert.equal(subs.list().length, 1, 'settings cannot overwrite subscriptions');
    assert.equal((await call('POST', '/api/subscriptions', { url: 'ftp://x' })).status, 400);
    const events = (await (await call('GET', '/api/subscriptions/events?from=2026-12-07&to=2026-12-13')).json()) as unknown[];
    assert.equal(events.length, 2);
    assert.equal((await call('GET', '/api/subscriptions/events?from=x&to=y')).status, 400);
    assert.equal(((await (await call('DELETE', `/api/subscriptions/${list[0].id}`)).json()) as unknown[]).length, 0);
  });
});
