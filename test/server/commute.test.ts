import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { CommuteDay, CommuteEvent } from '../../src/core/commute.ts';
import { createApp } from '../../src/server/app.ts';
import { commuteConfigFromEnv, CommuteService } from '../../src/server/commute.ts';
import { fakeDigitransit, planResponse } from '../digitransit-fixture.ts';
import { openTestStore, tempDir, type TestStore } from '../helpers.ts';

const TZ = 'Europe/Helsinki';
const KEY = 'test-key-not-real';
const CONFIG = { key: KEY, base: 'https://api.digitransit.fi' };
const HOME = { label: 'Kotikatu 1, Helsinki', lat: 60.17934, lon: 24.95211 };
/** December: Helsinki is UTC+2. */
const at = (local: string) => Date.parse(`${local}:00+02:00`);

const DAY: CommuteEvent[] = [
  { title: 'DSA lecture', start: '2026-12-14T10:15', end: '2026-12-14T12:00', location: 'Exactum, C222' },
  { title: 'Exercises', start: '2026-12-14T12:15', end: '2026-12-14T14:00', location: 'BK999 (Physicum)' },
  { title: 'Coffee', start: '2026-12-14T15:00', end: '2026-12-14T16:00', location: 'Café Regatta' },
  { title: 'Seminar', start: '2026-12-14T17:00', end: '2026-12-14T18:00', location: 'https://helsinki.zoom.us/j/1' },
  { title: 'Dinner', start: '2026-12-14T18:30', end: '2026-12-14T19:00', location: 'Ravintola Olematon' },
];

const summary = (day: CommuteDay) =>
  day.trips.map((t) => [t.from?.name ?? 'home', t.to?.name ?? 'home', t.itinerary?.start.slice(11) ?? null, t.itinerary?.end.slice(11) ?? null, t.lateBy, t.past, t.error]);

describe('commute service', () => {
  let dir: string;
  let clock: number;
  beforeEach(() => {
    dir = tempDir('sb-commute-');
    clock = at('2026-12-14T07:00');
  });
  const service = (fake: ReturnType<typeof fakeDigitransit>, dataDir = dir) => new CommuteService(CONFIG, { dataDir, tz: TZ, fetch: fake.fetch, now: () => clock });

  it('reads its key from the environment', () => {
    assert.equal(commuteConfigFromEnv({}), null);
    assert.equal(commuteConfigFromEnv({ SECONDBRAIN_DIGITRANSIT_KEY: '  ' }), null);
    assert.deepEqual(commuteConfigFromEnv({ SECONDBRAIN_DIGITRANSIT_KEY: ` ${KEY} ` }), CONFIG);
    assert.deepEqual(commuteConfigFromEnv({ SECONDBRAIN_DIGITRANSIT_KEY: KEY, SECONDBRAIN_DIGITRANSIT_URL: 'http://127.0.0.1:4396/' }), { key: KEY, base: 'http://127.0.0.1:4396' });
    assert.deepEqual(new CommuteService(null, { dataDir: dir, tz: TZ }).info(), { enabled: false, problem: 'SECONDBRAIN_DIGITRANSIT_KEY is not set' });
  });

  it('plans the day from home to each place and back', async () => {
    const fake = fakeDigitransit();
    const day = await service(fake).day('2026-12-14', DAY, HOME, 5);
    assert.deepEqual(summary(day), [
      ['home', 'Exactum, C222', '09:46', '10:08', 0, false, null],
      ['Exactum, C222', 'Café Regatta', '14:31', '14:53', 0, false, null],
      ['Café Regatta', 'home', '16:01', '16:23', 0, false, null],
    ]);
    assert.deepEqual(day.unplaced, [DAY[4]]);
    assert.deepEqual(day.atStart, []);
    assert.equal(day.error, null);
    assert.deepEqual(day.home, { label: HOME.label });
    assert.deepEqual(day.trips[0].next, { title: 'DSA lecture', start: '2026-12-14T10:15' });
    assert.equal(day.trips[0].itinerary?.legs[1].line, '55');

    // Every request carries the key; place searches stay in the HSL area with a rough focus.
    assert.ok(fake.calls.every((c) => c.headers['digitransit-subscription-key'] === KEY));
    const searches = fake.calls.filter((c) => c.url.pathname === '/geocoding/v1/search');
    assert.deepEqual(searches.map((c) => c.url.searchParams.get('text')), ['Exactum', 'Physicum', 'Café Regatta', 'Ravintola Olematon']);
    assert.equal(searches[0].url.searchParams.get('focus.point.lat'), '60.18');
    assert.equal(searches[0].url.searchParams.get('boundary.rect.max_lat'), '60.6');
    // Plans: home rounded to about 50 m, and the times in Helsinki's offset.
    const plans = fake.calls.filter((c) => c.query).map((c) => c.query!);
    assert.equal(plans.length, 3);
    assert.match(plans[0], /origin: \{location: \{coordinate: \{latitude: 60\.17900, longitude: 24\.95200\}\}\}/);
    assert.match(plans[0], /latestArrival: "2026-12-14T10:10\+02:00"/);
    assert.match(plans[2], /earliestDeparture: "2026-12-14T16:00\+02:00"/);
    assert.ok(!plans.join('').includes('60.17934'));
  });

  it('needs no trips for events at the starting point', async () => {
    const fake = fakeDigitransit();
    const exactum = { label: 'Exactum, Pietari Kalmin katu 5, Helsinki', lat: 60.20471, lon: 24.96211 };
    const day = await service(fake).day('2026-12-14', DAY.slice(0, 2), exactum, 5);
    assert.deepEqual([day.trips, day.unplaced], [[], []]);
    assert.deepEqual(day.atStart, DAY.slice(0, 2));
    assert.equal(fake.calls.filter((c) => c.query).length, 0, 'nothing to plan');
  });

  it('looks each place up once, also after a restart', async () => {
    const fake = fakeDigitransit();
    const first = service(fake);
    await first.day('2026-12-14', DAY, HOME, 5);
    const before = fake.calls.length;
    await first.day('2026-12-14', DAY, HOME, 5);
    assert.equal(fake.calls.length, before, 'places and plans come from the cache');
    assert.ok(existsSync(join(dir, 'commute.json')));
    assert.ok(!readFileSync(join(dir, 'commute.json'), 'utf8').includes(KEY));

    const again = fakeDigitransit();
    clock += 31 * 60_000; // plans are old by now, places are not
    const restarted = service(again);
    const day = await restarted.day('2026-12-14', DAY, HOME, 5);
    assert.equal(again.calls.filter((c) => c.url.pathname.startsWith('/geocoding')).length, 0);
    assert.equal(again.calls.filter((c) => c.query).length, 3);
    assert.equal(day.trips.length, 3);
  });

  it('catches the next connection when running late, and drops trips that are over', async () => {
    const fake = fakeDigitransit();
    const commute = service(fake);
    clock = at('2026-12-14T10:00');
    let day = await commute.day('2026-12-14', DAY.slice(0, 1), HOME, 5);
    // Arriving by 10:10 meant leaving at 9:46; the next bus gets there 8 minutes late.
    assert.deepEqual(summary(day)[0], ['home', 'Exactum, C222', '10:01', '10:23', 8, false, null]);
    assert.match(fake.calls.at(-1)!.query!, /earliestDeparture: "2026-12-14T10:00\+02:00"/);

    // Once the lecture has started, the trip there is over and not planned again.
    clock = at('2026-12-14T10:20');
    let asked = fake.calls.length;
    day = await commute.day('2026-12-14', DAY.slice(0, 1), HOME, 5);
    assert.deepEqual(summary(day)[0], ['home', 'Exactum, C222', null, null, 0, true, null]);
    assert.deepEqual(fake.calls.slice(asked).map((c) => /(latestArrival|earliestDeparture): "([^"]+)"/.exec(c.query ?? '')?.slice(1)), [['earliestDeparture', '2026-12-14T12:00+02:00']]);
    // Going home after the lecture ended: from now on.
    clock = at('2026-12-14T12:30');
    asked = fake.calls.length;
    day = await commute.day('2026-12-14', DAY.slice(0, 1), HOME, 5);
    assert.deepEqual(summary(day)[1], ['Exactum, C222', 'home', '12:31', '12:53', 0, false, null]);
    assert.deepEqual(fake.calls.slice(asked).map((c) => /(latestArrival|earliestDeparture): "([^"]+)"/.exec(c.query ?? '')?.slice(1)), [['earliestDeparture', '2026-12-14T12:30+02:00']]);
  });

  it('says why when Digitransit cannot help', async () => {
    // A wrong key: nothing can be looked up.
    let day = await service(fakeDigitransit({ key: 'another-key' })).day('2026-12-14', DAY, HOME, 5);
    assert.match(day.error ?? '', /refused the request \(HTTP 401\): check SECONDBRAIN_DIGITRANSIT_KEY/);
    assert.deepEqual([day.trips, day.unplaced], [[], []]);

    // No connection at that time.
    day = await service(fakeDigitransit({ plan: () => planResponse([], ['NO_TRANSIT_CONNECTION']) }), tempDir('sb-commute-')).day('2026-12-14', DAY.slice(0, 1), HOME, 5);
    assert.deepEqual(summary(day)[0], ['home', 'Exactum, C222', null, null, 0, false, 'NO_TRANSIT_CONNECTION']);

    // GraphQL errors and rate limits become messages.
    day = await service(fakeDigitransit({ plan: () => ({ errors: [{ message: 'Validation error' }] }) }), tempDir('sb-commute-')).day('2026-12-14', DAY.slice(0, 1), HOME, 5);
    assert.equal(day.error, 'Digitransit could not plan the trip: Validation error');
    assert.equal(day.trips[0].error, 'UNAVAILABLE');
  });

  it('shows the last plan when offline', async () => {
    let offline = false;
    const fake = fakeDigitransit({ fail: () => (offline ? new TypeError('fetch failed') : undefined) });
    const commute = service(fake);
    await commute.day('2026-12-14', DAY.slice(0, 1), HOME, 5);
    offline = true;
    clock += 45 * 60_000;
    const day = await commute.day('2026-12-14', DAY.slice(0, 1), HOME, 5);
    assert.equal(day.error, 'could not reach Digitransit (offline?)');
    assert.deepEqual(summary(day)[0], ['home', 'Exactum, C222', '09:46', '10:08', 0, false, null]);
    assert.equal(day.trips[0].stale, true);
  });

  it('finds addresses for the starting point', async () => {
    const fake = fakeDigitransit();
    const commute = service(fake);
    assert.deepEqual(await commute.searchPlaces('Ko', 'fi'), []);
    assert.equal(fake.calls.length, 0);
    assert.deepEqual(await commute.searchPlaces('Kotikatu 1', 'en'), [
      { label: 'Kotikatu 1, Helsinki', lat: 60.17934, lon: 24.95211 },
      { label: 'Kotikatu, Helsinki', lat: 60.17901, lon: 24.95102 },
    ]);
    assert.equal(fake.calls[0].url.pathname, '/geocoding/v1/autocomplete');
    assert.equal(fake.calls[0].url.searchParams.get('lang'), 'en');
  });
});

describe('commute over the API', () => {
  let t: TestStore;
  let dir: string;
  beforeEach(() => {
    t = openTestStore({ now: () => new Date(at('2026-12-14T07:00')) });
    dir = tempDir('sb-commute-api-');
  });
  afterEach(() => t.cleanup());

  type Body = Record<string, unknown>;
  const call = (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) =>
    app.request(`http://127.0.0.1:4310${path}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  it('goes straight to the coordinates of a place picked from the suggestions', async () => {
    const fake = fakeDigitransit();
    const commute = new CommuteService(CONFIG, { dataDir: dir, tz: TZ, fetch: fake.fetch, now: () => at('2026-12-14T07:00') });
    const app = createApp({ store: t.store, port: 4310, commute });
    // Not in the fake address search at all: only the saved coordinates can place it.
    t.store.create({ type: 'event', title: 'Study group', start: '2026-12-14T16:00', end: '2026-12-14T18:00', props: { location: 'Väre, Otaniementie 14, Espoo', geo: '60.18450,24.82700' } });
    t.store.create({ type: 'event', title: 'Typed place', start: '2026-12-14T19:00', end: '2026-12-14T20:00', props: { location: 'Nowhere In Particular' } });
    await call(app, 'PATCH', '/api/settings', { commuteHome: HOME });
    const day = (await (await call(app, 'GET', '/api/commute?date=2026-12-14')).json()) as CommuteDay;
    assert.deepEqual(summary(day).map((s) => s.slice(0, 2)), [
      ['home', 'Väre, Otaniementie 14, Espoo'],
      ['Väre, Otaniementie 14, Espoo', 'home'],
    ]);
    assert.deepEqual(day.unplaced.map((e) => e.title), ['Typed place']);
    const searches = fake.calls.filter((c) => c.url.pathname === '/geocoding/v1/search').map((c) => c.url.searchParams.get('text'));
    assert.deepEqual(searches, ['Nowhere In Particular'], 'the picked place is never searched');
    const plans = fake.calls.filter((c) => c.query).map((c) => c.query!);
    assert.match(plans[0], /destination: \{location: \{coordinate: \{latitude: 60\.18450, longitude: 24\.82700\}\}\}/);
  });

  it('is off without a key', async () => {
    const app = createApp({ store: t.store, port: 4310 });
    assert.equal((await call(app, 'GET', '/api/commute')).status, 503);
    assert.deepEqual(await (await call(app, 'GET', '/api/commute/places?q=Kotikatu')).json(), []);
    assert.deepEqual(((await (await call(app, 'GET', '/api/bootstrap')).json()) as Body).commute, { enabled: false });
  });

  it("plans the day's events once a starting point is set", async () => {
    const fake = fakeDigitransit();
    const commute = new CommuteService(CONFIG, { dataDir: dir, tz: TZ, fetch: fake.fetch, now: () => at('2026-12-14T07:00') });
    const app = createApp({ store: t.store, port: 4310, commute });
    t.store.create({ type: 'event', title: 'DSA lecture', start: '2026-12-07T10:15', end: '2026-12-07T12:00', rrule: 'FREQ=WEEKLY;BYDAY=MO', props: { location: 'Exactum, C222' } });
    t.store.create({ type: 'event', title: 'Call', start: '2026-12-14T13:00', end: '2026-12-14T13:30', props: { location: 'Teams' } });

    // Nothing is planned (or sent) without a starting point.
    let res = await call(app, 'GET', '/api/commute?date=2026-12-14');
    assert.deepEqual(await res.json(), { date: '2026-12-14', home: null, trips: [], unplaced: [], atStart: [], fetchedAt: null, error: null });
    assert.equal(fake.calls.length, 0);

    // The starting point and margin are checked when saved.
    let settings = (await (await call(app, 'PATCH', '/api/settings', { commuteHome: { label: 'Kotikatu 1, Helsinki', lat: 60.179343219, lon: 24.95211 }, commuteMargin: '10' })).json()) as Body;
    assert.deepEqual([settings.commuteHome, settings.commuteMargin], [{ label: 'Kotikatu 1, Helsinki', lat: 60.17934, lon: 24.95211 }, 10]);
    res = await call(app, 'GET', '/api/commute?date=2026-12-14');
    const day = (await res.json()) as CommuteDay;
    assert.deepEqual(summary(day), [
      ['home', 'Exactum, C222', '09:41', '10:03', 0, false, null],
      ['Exactum, C222', 'home', '12:01', '12:23', 0, false, null],
    ]);
    assert.equal((await call(app, 'GET', '/api/commute?date=14.12.2026')).status, 400);

    const places = (await (await call(app, 'GET', '/api/commute/places?q=Kotikatu&lang=fi')).json()) as { label: string }[];
    assert.equal(places[0].label, 'Kotikatu 1, Helsinki');
    // An invalid starting point clears it (the store drops settings set to null).
    settings = (await (await call(app, 'PATCH', '/api/settings', { commuteHome: { lat: 'x' }, commuteMargin: 500 })).json()) as Body;
    assert.deepEqual([settings.commuteHome ?? null, settings.commuteMargin], [null, 60]);

    // The key never leaves the server.
    const bootstrap = await (await call(app, 'GET', '/api/bootstrap')).text();
    assert.deepEqual((JSON.parse(bootstrap) as Body).commute, { enabled: true });
    assert.ok(![bootstrap, JSON.stringify(day), JSON.stringify(places), JSON.stringify(settings)].some((text) => text.includes(KEY)));
  });
});
