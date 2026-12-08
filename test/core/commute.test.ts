import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildTrips,
  eventsForDay,
  geoFromProps,
  geoText,
  homeFromSettings,
  isRemoteLocation,
  marginFromSettings,
  minutesLate,
  normalizePlan,
  offsetIso,
  pickItinerary,
  placeMatches,
  placeQueries,
  planQuery,
  shortEventTitle,
  showTomorrow,
  tripsAhead,
  type CommuteDay,
  type CommuteEvent,
  type CommutePlace,
  type Itinerary,
} from '../../src/core/commute.ts';
import type { Item } from '../../src/core/types.ts';
import { itineraryNode, planResponse } from '../digitransit-fixture.ts';

const TZ = 'Europe/Helsinki';
const HOME = { label: 'Kotikatu 1, Helsinki', lat: 60.17934, lon: 24.95211 };
const EXACTUM: CommutePlace = { name: 'Exactum', label: 'Exactum, Pietari Kalmin katu 5, Helsinki', lat: 60.20471, lon: 24.96211 };
const PHYSICUM: CommutePlace = { name: 'Physicum', label: 'Physicum, Gustaf Hällströmin katu 2, Helsinki', lat: 60.20509, lon: 24.96276 };
const PORTHANIA: CommutePlace = { name: 'Porthania', label: 'Porthania, Yliopistonkatu 3, Helsinki', lat: 60.17012, lon: 24.94853 };
const NEXT_DOOR: CommutePlace = { name: 'Kotikatu 3', label: 'Kotikatu 3, Helsinki', lat: 60.1795, lon: 24.9525 };

const ev = (title: string, start: string, end: string, place: CommutePlace): CommuteEvent & { place: CommutePlace } => ({
  title,
  start: `2026-12-14T${start}`,
  end: `2026-12-14T${end}`,
  location: place.name,
  place,
});

describe('commute: place text', () => {
  it('turns calendar places into address searches', () => {
    assert.deepEqual(placeQueries('Exactum, C222'), ['Exactum']);
    assert.deepEqual(placeQueries('BK999 (Physicum)'), ['Physicum']);
    assert.deepEqual(placeQueries('Exactum, C222, Exactum, D333'), ['Exactum']);
    assert.deepEqual(placeQueries('Chemicum, sali A129'), ['Chemicum']);
    assert.deepEqual(placeQueries('Päärakennus, Auditorium, Porthania, P1'), ['Porthania']);
    // Apple Calendar: the venue on the first line, its address on the second.
    assert.deepEqual(placeQueries('Ravintola Esimerkki\nEsimerkkikatu 1, 00100 Helsinki, Finland'), ['Esimerkkikatu 1, 00100 Helsinki, Finland', 'Ravintola Esimerkki']);
    // Streets before other names: "Hammaslääkäri" alone would find any dentist.
    assert.deepEqual(placeQueries('Hammaslääkäri, Kalevankatu'), ['Kalevankatu', 'Hammaslääkäri']);
    assert.deepEqual(placeQueries('Kumpulan kampus'), ['Kumpulan kampus']);
    assert.deepEqual(placeQueries('Esimerkkitie 10b\nEspoo, Finland'), ['Esimerkkitie 10b']);
    for (const room of ['Lecture hall A1', 'Sali 2', 'Exam hall', '  ']) assert.deepEqual(placeQueries(room), [], room);
  });

  it('leaves online meetings out', () => {
    for (const text of ['Zoom', 'https://helsinki.zoom.us/j/123', 'Microsoft Teams -kokous', 'Etäyhteys', 'online']) assert.equal(isRemoteLocation(text), true, text);
    for (const text of ['Exactum, C222', 'Etelä-Haaga', 'Café Regatta', 'Kumpulan kampus']) assert.equal(isRemoteLocation(text), false, text);
  });

  it('accepts a search result only when it names the place', () => {
    assert.equal(placeMatches('Exactum', EXACTUM), true);
    assert.equal(placeMatches('Exactumissa', EXACTUM), true);
    assert.equal(placeMatches('Café Regatta', { name: 'Cafe Regatta', label: 'Cafe Regatta, Merikannontie 8, Helsinki' }), true);
    assert.equal(placeMatches('Café Regatta', { name: 'Café Ri-Ga', label: 'Café Ri-Ga, Kerava' }), false);
    assert.equal(placeMatches('Mikonkatu 15 15, 00100 Helsinki, Finland', { name: 'Mikonkatu 15', label: 'Mikonkatu 15, Helsinki' }), true);
    assert.equal(placeMatches('Sali 2', { name: 'Salinmetsä 2', label: 'Salinmetsä 2, Lohja' }), false);
    assert.equal(placeMatches('Kalevankatu', { name: 'Kaikukadun hammaslääkärit', label: 'Kaikukadun hammaslääkärit, Kaikukatu 2, Helsinki' }), false);
    assert.equal(placeMatches('Helsinki', { name: 'Helsinki', label: 'Helsinki' }), false);
  });
});

describe('commute: the day', () => {
  const item = (p: Partial<Item>): Item => ({ type: 'event', title: 'x', start: null, end: null, rrule: null, exdates: [], props: {}, deletedAt: null, ...p }) as unknown as Item;

  it('collects timed events with a place, own and subscribed', () => {
    const items = [
      item({ title: 'DSA lecture', start: '2026-12-07T10:15', end: '2026-12-07T12:00', rrule: 'FREQ=WEEKLY;BYDAY=MO', props: { location: 'Exactum, C222' } }),
      item({ title: 'Skipped this week', start: '2026-12-07T14:00', end: '2026-12-07T15:00', rrule: 'FREQ=WEEKLY', exdates: ['2026-12-14T14:00'], props: { location: 'Physicum' } }),
      item({ title: 'Ski trip', start: '2026-12-14', end: '2026-12-14', props: { location: 'Ruka' } }),
      item({ title: 'No place', start: '2026-12-14T08:00', end: '2026-12-14T09:00' }),
      item({ title: 'Trashed', start: '2026-12-14T09:00', end: '2026-12-14T10:00', props: { location: 'Porthania' }, deletedAt: '2026-12-01T10:00:00Z' }),
      item({ type: 'task', title: 'A task', start: '2026-12-14T11:00', props: { location: 'Porthania' } }),
      item({ title: 'No end', start: '2026-12-14T19:00', props: { location: 'Cafe Regatta' } }),
    ];
    const external = [
      { title: 'DSA lecture', start: '2026-12-14T10:15', end: '2026-12-14T12:00', allDay: false, location: 'Exactum, C222' },
      { title: 'Concert', start: '2026-12-14T18:00', end: '2026-12-14T20:00', allDay: false, location: 'Ääniwalli\nPälkäneentie 13b, 00510 Helsinki' },
      { title: 'Holiday', start: '2026-12-14', end: '2026-12-14', allDay: true, location: 'Somewhere' },
      { title: 'Tomorrow', start: '2026-12-15T09:00', end: '2026-12-15T10:00', allDay: false, location: 'Exactum' },
    ];
    assert.deepEqual(eventsForDay(items, external, '2026-12-14', TZ), [
      { title: 'DSA lecture', start: '2026-12-14T10:15', end: '2026-12-14T12:00', location: 'Exactum, C222' },
      { title: 'Concert', start: '2026-12-14T18:00', end: '2026-12-14T20:00', location: 'Ääniwalli\nPälkäneentie 13b, 00510 Helsinki' },
      { title: 'No end', start: '2026-12-14T19:00', end: '2026-12-14T20:00', location: 'Cafe Regatta' },
    ]);
  });

  it('carries the coordinates of a place picked from the suggestions', () => {
    const items = [
      item({ title: 'Study group', start: '2026-12-14T16:00', end: '2026-12-14T18:00', props: { location: 'Kaisa-talo, Kaikukatu 4, Helsinki', geo: '60.17840,24.94980' } }),
      item({ title: 'Broken geo', start: '2026-12-14T19:00', end: '2026-12-14T20:00', props: { location: 'Porthania', geo: 'somewhere' } }),
    ];
    assert.deepEqual(eventsForDay(items, [], '2026-12-14', TZ), [
      { title: 'Study group', start: '2026-12-14T16:00', end: '2026-12-14T18:00', location: 'Kaisa-talo, Kaikukatu 4, Helsinki', point: { lat: 60.1784, lon: 24.9498 } },
      { title: 'Broken geo', start: '2026-12-14T19:00', end: '2026-12-14T20:00', location: 'Porthania' },
    ]);
  });

  it('reads and writes saved coordinates', () => {
    assert.deepEqual(geoFromProps('60.20471,24.96211'), { lat: 60.20471, lon: 24.96211 });
    assert.deepEqual(geoFromProps(' -33.9, 151.2 '), { lat: -33.9, lon: 151.2 });
    for (const bad of [undefined, null, 60.2, '', 'Exactum', '60.2', '95,24', '60,200', '60.2,24.9,1']) assert.equal(geoFromProps(bad), null, String(bad));
    assert.equal(geoText({ lat: 60.204712345, lon: 24.9621 }), '60.20471,24.96210');
  });

  it('plans home → places → home, arriving early', () => {
    const trips = buildTrips(
      [
        ev('Exercises', '12:15', '14:00', PHYSICUM), // next door to Exactum: no trip in between
        ev('Lecture', '10:15', '12:00', EXACTUM),
        ev('Concert', '18:00', '20:00', PORTHANIA),
      ],
      HOME,
      5,
      TZ,
    );
    assert.deepEqual(
      trips.map((t) => [t.kind, t.from?.name ?? 'home', t.to?.name ?? 'home', t.arriveBy, t.notBefore, t.next?.title ?? null, t.prev?.title ?? null]),
      [
        ['out', 'home', 'Exactum', '2026-12-14T10:10', null, 'Lecture', null],
        ['between', 'Exactum', 'Porthania', '2026-12-14T17:55', '2026-12-14T14:00', 'Concert', 'Exercises'],
        ['back', 'Porthania', 'home', null, '2026-12-14T20:00', null, 'Concert'],
      ],
    );
  });

  it('goes home in between for an event at home, and plans nothing for a day at home', () => {
    const trips = buildTrips([ev('Lecture', '10:15', '12:00', EXACTUM), ev('Sauna', '16:00', '17:00', NEXT_DOOR), ev('Concert', '18:00', '20:00', PORTHANIA)], HOME, 0, TZ);
    assert.deepEqual(
      trips.map((t) => [t.kind, t.to?.name ?? 'home', t.arriveBy]),
      [
        ['out', 'Exactum', '2026-12-14T10:15'],
        ['back', 'home', '2026-12-14T16:00'],
        ['out', 'Porthania', '2026-12-14T18:00'],
        ['back', 'home', null],
      ],
    );
    assert.deepEqual(buildTrips([ev('Sauna', '16:00', '17:00', NEXT_DOOR)], HOME, 5, TZ), []);
    assert.deepEqual(buildTrips([], HOME, 5, TZ), []);
  });
});

describe('commute: routing', () => {
  it('asks Digitransit for the right time and places', () => {
    const q = planQuery({ lat: 60.179, lon: 24.952 }, EXACTUM, { arriveBy: '2026-12-08T09:10' }, TZ);
    assert.match(q, /latestArrival: "2026-12-08T09:10\+02:00"/);
    assert.match(q, /origin: \{location: \{coordinate: \{latitude: 60\.17900, longitude: 24\.95200\}\}\}/);
    assert.match(q, /destination: \{location: \{coordinate: \{latitude: 60\.20471, longitude: 24\.96211\}\}\}/);
    assert.match(planQuery(EXACTUM, HOME, { departAfter: '2026-06-08T16:05' }, TZ), /earliestDeparture: "2026-06-08T16:05\+03:00"/);
    assert.equal(offsetIso('2026-03-29T03:30', TZ), '2026-03-29T04:30+03:00'); // the spring gap moves forward
    assert.throws(() => offsetIso('2026-12-08', TZ));
  });

  it("reads Digitransit's answer, with real-time delays", () => {
    const leave = Date.parse('2026-12-08T08:40:00+02:00');
    const { itineraries, errors } = normalizePlan(planResponse([itineraryNode(leave, { line: '55', delay: 3 })]), TZ);
    assert.deepEqual(errors, []);
    const [it0] = itineraries;
    assert.equal(it0.start, '2026-12-08T08:43');
    assert.equal(it0.end, '2026-12-08T09:05');
    assert.equal(it0.transfers, 0);
    assert.deepEqual(
      it0.legs.map((l) => [l.mode, l.line, l.from, l.start, l.delay, l.realtime, l.minutes]),
      [
        ['WALK', null, 'Origin', '2026-12-08T08:40', 0, false, 4],
        ['BUS', '55', 'Hakaniemi', '2026-12-08T08:47', 3, true, 15],
        ['WALK', null, 'Kumpulan kampus', '2026-12-08T09:02', 0, false, 3],
      ],
    );
    assert.equal(it0.legs[1].stopCode, 'H2093');
    assert.equal(it0.legs[1].platform, '3');
    assert.equal(it0.legs[1].headsign, 'Kumpulan kampus');
    assert.deepEqual(normalizePlan(planResponse([], ['NO_TRANSIT_CONNECTION']), TZ), { itineraries: [], errors: ['NO_TRANSIT_CONNECTION'] });
    assert.deepEqual(normalizePlan({ errors: [{ message: 'bad' }] }, TZ), { itineraries: [], errors: [] });
  });

  it('picks the itinerary that fits', () => {
    const it = (start: string, end: string, transfers = 0): Itinerary => ({ start: `2026-12-08T${start}`, end: `2026-12-08T${end}`, minutes: 20, walkMeters: 300, transfers, legs: [] });
    const list = [it('08:30', '08:52'), it('08:44', '09:07', 1), it('08:43', '09:08'), it('08:50', '09:14')];
    // Arriving by 9:10: the latest departure, and one minute earlier without a change.
    assert.deepEqual(pickItinerary(list, { arriveBy: '2026-12-08T09:10' }), list[2]);
    // ... but not one that leaves before the previous event ends.
    assert.equal(pickItinerary(list, { arriveBy: '2026-12-08T09:10', notBefore: '2026-12-08T08:45' }), null);
    // Leaving after 8:40: the earliest arrival.
    assert.deepEqual(pickItinerary(list, { departAfter: '2026-12-08T08:40' }), list[2]);
    assert.equal(pickItinerary([], { departAfter: '2026-12-08T08:40' }), null);
    assert.equal(minutesLate(list[3], '2026-12-08T09:10', TZ), 4);
    assert.equal(minutesLate(list[0], '2026-12-08T09:10', TZ), 0);
  });
});

describe('commute: on the Today page', () => {
  const trip = (arriveBy: string | null, end: string | null, past = false) =>
    ({ kind: 'out', from: null, to: EXACTUM, arriveBy, notBefore: null, next: null, prev: null, itinerary: end ? { start: '', end, minutes: 0, walkMeters: 0, transfers: 0, legs: [] } : null, lateBy: 0, past, error: null, stale: false }) as const;
  const day = (p: Partial<CommuteDay>): CommuteDay => ({ date: '2026-12-08', home: { label: 'Koti' }, trips: [], unplaced: [], atStart: [], fetchedAt: null, error: null, ...p });
  const lecture = { title: 'Lecture', start: '2026-12-08T12:15', end: '2026-12-08T14:00', location: 'Exactum, C222' };

  it("moves on to tomorrow once today's trips are done", () => {
    const today = day({ trips: [trip('2026-12-08T12:10', '2026-12-08T12:05'), trip(null, '2026-12-08T18:30')] });
    assert.equal(tripsAhead(today, '2026-12-08T08:00').length, 2);
    assert.equal(tripsAhead(today, '2026-12-08T13:00').length, 1);
    assert.equal(showTomorrow(today, '2026-12-08T13:00'), false);
    assert.equal(showTomorrow(today, '2026-12-08T19:00'), true);
    assert.equal(tripsAhead(day({ trips: [trip('2026-12-08T12:10', null, true)] }), '2026-12-08T08:00').length, 0);
    // A day with nothing to go to: tomorrow at once.
    assert.equal(showTomorrow(day({}), '2026-12-08T08:00'), true);
  });

  it('stays on today to explain events at the starting point or not found', () => {
    assert.equal(showTomorrow(day({ atStart: [lecture] }), '2026-12-08T08:00'), false);
    assert.equal(showTomorrow(day({ unplaced: [lecture] }), '2026-12-08T08:00'), false);
    assert.equal(showTomorrow(day({ atStart: [lecture] }), '2026-12-08T15:00'), true);
  });

  it("shortens Sisu's event titles", () => {
    assert.equal(
      shortEventTitle('TKT10002, Ohjelmoinnin perusteet, Ohjelmoinnin perusteet, Lähiopetus 1.9.–20.10.2026 - Harjoitukset - Ryhmä 3 - Exactum, C222'),
      'Ohjelmoinnin perusteet, Harjoitukset',
    );
    assert.equal(shortEventTitle('MAT11001, Johdatus yliopistomatematiikkaan, Luennot 2026 - Luennot '), 'Johdatus yliopistomatematiikkaan, Luennot');
    assert.equal(
      shortEventTitle('TKT10002, Ohjelmoinnin perusteet, Kurssitentti 20.10.2026 - MLTDK, Tietojenkäsittelytiede, Kurssikoetilaisuus (20.10.2026) - MLTDK, Tietojenkäsittelytiede, Kurssikoetilaisuus (20.10.2026) - Exactum, C222'),
      'Ohjelmoinnin perusteet, Kurssikoetilaisuus (20.10.2026)',
    );
    for (const title of ['Csoc ryhmätyö', 'DSA lecture', 'TKT10002 - exam', 'Coffee, cake - and talk']) assert.equal(shortEventTitle(title), title);
  });
});

describe('commute: settings', () => {
  it('checks the starting point and the margin', () => {
    assert.deepEqual(homeFromSettings({ label: ' Kotikatu 1, Helsinki ', lat: 60.179343219, lon: '24.952111' }), { label: 'Kotikatu 1, Helsinki', lat: 60.17934, lon: 24.95211 });
    assert.deepEqual(homeFromSettings({ lat: 60.1, lon: 24.9 }), { label: '60.1000, 24.9000', lat: 60.1, lon: 24.9 });
    for (const bad of [null, 'home', { lat: 91, lon: 0 }, { lat: null, lon: 24 }, { lat: 'x', lon: 1 }]) assert.equal(homeFromSettings(bad), null);
    assert.deepEqual([marginFromSettings('7'), marginFromSettings(99), marginFromSettings(-3), marginFromSettings('x'), marginFromSettings(undefined)], [7, 60, 0, 5, 5]);
  });
});
