// Commute with HSL public transport: the pure part. Which trips a day's
// schedule needs (home → the first place, between places, back home), how a
// calendar event's place text becomes address searches, the routing query for
// Digitransit (the API behind HSL's Journey Planner), and how its answer
// becomes what the Today page shows. The network side is src/server/commute.ts.
import { DateTime } from 'luxon';
import { occurrencesBetween } from './recurrence.ts';
import { addMinutesLocal, isDateTime, localToMs, minutesBetween, msToLocal } from './time.ts';
import type { Item } from './types.ts';

export interface Point {
  lat: number;
  lon: number;
}

/** Where an event's place text was found, e.g. "Exactum" at Pietari Kalmin katu 5. */
export interface CommutePlace extends Point {
  name: string;
  label: string;
}

/** The starting point chosen in Settings (usually home). */
export interface CommuteHome extends Point {
  label: string;
}

/** A timed event with a place, on one day (local date-times). */
export interface CommuteEvent {
  title: string;
  start: string;
  end: string;
  location: string;
  /** Exact coordinates, when the place was picked from the suggestions (props.geo). */
  point?: Point;
}

/**
 * An event's saved coordinates (props.geo, "60.20471,24.96211"), written when
 * its place is picked from the suggestions. Anything else reads as none.
 */
export function geoFromProps(value: unknown): Point | null {
  if (typeof value !== 'string') return null;
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(value);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

/** props.geo for a point: five decimals is about a metre. */
export function geoText(p: Point): string {
  return `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
}

/** A trip the day needs, from one place to the next (null = home). */
export interface TripSpec {
  kind: 'out' | 'between' | 'back';
  from: CommutePlace | null;
  to: CommutePlace | null;
  /** Be there by this local time: the next event's start minus the margin. */
  arriveBy: string | null;
  /** Leave no earlier than this: the end of the event before. */
  notBefore: string | null;
  /** The event the trip leads to. */
  next: { title: string; start: string } | null;
  /** The event the trip comes from. */
  prev: { title: string; end: string } | null;
}

export interface Leg {
  /** WALK, BUS, TRAM, SUBWAY, RAIL, FERRY, … */
  mode: string;
  /** The line, e.g. "55", "M1", "I"; null for walking. */
  line: string | null;
  headsign: string | null;
  from: string;
  to: string;
  /** The stop's code as shown at the stop, e.g. "H2043". */
  stopCode: string | null;
  platform: string | null;
  /** Local departure and arrival, with real-time estimates when there are any. */
  start: string;
  end: string;
  /** Minutes late (+) or early (−) by real-time data; 0 when on time or unknown. */
  delay: number;
  /** The vehicle reports real-time data. */
  realtime: boolean;
  minutes: number;
  meters: number;
}

export interface Itinerary {
  /** Leave and arrive (local), walking included. */
  start: string;
  end: string;
  minutes: number;
  walkMeters: number;
  transfers: number;
  legs: Leg[];
}

/** A trip with its plan, as GET /api/commute returns it. */
export interface Trip extends TripSpec {
  itinerary: Itinerary | null;
  /** Minutes late for the next event when even the first possible connection is too late. */
  lateBy: number;
  /** Over already (not planned). */
  past: boolean;
  /** Why there is no itinerary: a routing error code such as NO_TRANSIT_CONNECTION. */
  error: string | null;
  /** An older plan, shown because the latest update failed. */
  stale: boolean;
}

export interface CommuteDay {
  date: string;
  home: { label: string } | null;
  trips: Trip[];
  /** Events whose place could not be found on the map. */
  unplaced: CommuteEvent[];
  /** Events at the starting point itself: no trip needed. */
  atStart: CommuteEvent[];
  fetchedAt: string | null;
  /** Why the latest update failed (older plans may still be included). */
  error: string | null;
}

/** Places this close count as the same place (no trip between them). */
export const SAME_PLACE_M = 400;
/** Events this close to the starting point are at home. */
export const AT_HOME_M = 250;
export const DEFAULT_MARGIN = 5;

// ── Settings ─────────────────────────────────────────────────────────

const round = (n: number, decimals: number): number => Math.round(n * 10 ** decimals) / 10 ** decimals;

export function roundPoint(p: Point, decimals: number): Point {
  return { lat: round(p.lat, decimals), lon: round(p.lon, decimals) };
}

/** The starting point stored in settings, checked; null when unset or invalid. */
export function homeFromSettings(value: unknown): CommuteHome | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const lat = Number(v.lat);
  const lon = Number(v.lon);
  if (v.lat === null || v.lon === null || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const label = typeof v.label === 'string' && v.label.trim() ? v.label.trim().slice(0, 120) : `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  return { label, lat: round(lat, 5), lon: round(lon, 5) };
}

/** Minutes to be there before an event starts (0–60, default 5). */
export function marginFromSettings(value: unknown): number {
  if (value === null || value === undefined || value === '') return DEFAULT_MARGIN;
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.max(0, Math.min(60, n)) : DEFAULT_MARGIN;
}

// ── Place text ───────────────────────────────────────────────────────

/** Lower case without accents, for comparing names ("Café" = "cafe"). */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const words = (text: string): string[] => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const REMOTE_WORDS = new Set(['zoom', 'teams', 'skype', 'webex', 'whereby', 'discord', 'online', 'remote', 'virtual', 'verkossa', 'virtuaalinen']);
const REMOTE_FI = /^eta(na|yhte|luento|opetus|tapaaminen|kokous|tyo)/;

/** A meeting link or an online meeting rather than a place to go to. */
export function isRemoteLocation(text: string): boolean {
  if (/https?:\/\/|www\.|zoom\.us|meet\.google|teams\.microsoft/i.test(text)) return true;
  return words(text).some((w) => REMOTE_WORDS.has(w) || REMOTE_FI.test(w));
}

/** Words that name a room or a part of a building rather than a place. */
const ROOM_WORDS = new Set([
  'sali', 'luentosali', 'auditorio', 'auditorium', 'aud', 'luokka', 'luokkahuone', 'huone', 'room', 'hall', 'lecture',
  'paarakennus', 'main', 'building', 'rakennus', 'aula', 'kerros', 'krs', 'floor', 'lab', 'laboratorio', 'seminaarihuone',
  'seminar', 'neuvotteluhuone', 'meeting', 'exam', 'tentti', 'tenttisali', 'classroom',
]);
/** "A111", "BK107", "15", "13b": a room or house number. */
const CODE = /^[a-z]{0,3}\d{1,4}[a-z]?$/;
const STREET_END = /(katu|tie|kuja|polku|vayla|raitti|ranta|puistikko|tori|aukio|kaari|rinne|gatan|vagen|grand|stigen|torget|street|road|avenue|square)$/;
const POSTCODE = /\b\d{5}\b/;
/** City and country names: they do not identify a place on their own. */
const AREA_WORDS = new Set([
  'helsinki', 'helsingfors', 'espoo', 'esbo', 'vantaa', 'vanda', 'kauniainen', 'grankulla', 'kerava', 'kervo', 'kirkkonummi', 'kyrkslatt',
  'sipoo', 'sibbo', 'tuusula', 'tusby', 'siuntio', 'sjundea', 'finland', 'suomi', 'uusimaa', 'nyland',
]);
const STOP_WORDS = new Set(['the', 'and', 'for', 'och']);

const isStreetLike = (part: string): boolean => words(part).some((w) => w.length >= 4 && !/\d/.test(w) && STREET_END.test(w));

/** A part of the place text without room codes and words like "sali" or "Auditorium". */
function cleanPart(part: string): string {
  return part
    .split(/\s+/)
    .filter((token) => {
      const f = fold(token).replace(/[^\p{L}\p{N}]/gu, '');
      if (!f || ROOM_WORDS.has(f) || CODE.test(f)) return false;
      return !(f.length < 3 && token === token.toUpperCase());
    })
    .join(' ')
    .replace(/^[\s\-–:]+|[\s\-–:]+$/g, '');
}

/**
 * Address searches to try for an event's place text, best first: a full
 * street address ("Mikonkatu 15, 00100 Helsinki"), then street names, then
 * building or venue names without room codes ("Exactum, B123" → "Exactum").
 * Empty when nothing in it names a place ("Sali 2").
 */
export function placeQueries(location: string, max = 3): string[] {
  const addresses: string[] = [];
  const streets: string[] = [];
  const names: string[] = [];
  for (const line of location.split(/\r?\n|\\n/).map((l) => l.trim())) {
    if (!line) continue;
    if (POSTCODE.test(line)) {
      addresses.push(line);
      continue;
    }
    for (const raw of line.split(/[,;()|/]|\s[-–]\s/)) {
      const part = raw.trim();
      if (!part) continue;
      if (isStreetLike(part)) streets.push(part);
      else {
        // A city or country name alone ("Espoo", "Finland") is not a place to go to.
        const name = cleanPart(part);
        if ((name.match(/\p{L}/gu) ?? []).length >= 3 && significant(name).length > 0) names.push(name);
      }
    }
  }
  const seen = new Set<string>();
  return [...addresses, ...streets, ...names].filter((q) => !seen.has(fold(q)) && !!seen.add(fold(q))).slice(0, max);
}

const significant = (text: string): string[] =>
  words(text).filter((w) => w.length >= 3 && !/\d/.test(w) && !AREA_WORDS.has(w) && !ROOM_WORDS.has(w) && !STOP_WORDS.has(w));

/**
 * Whether a search result is really the place asked for: every distinctive
 * word of the query is in its name or address (inflected forms allowed).
 * Address search always returns something, e.g. "Salinmetsä 2, Lohja" for "Sali 2".
 */
export function placeMatches(query: string, place: { name: string; label: string }): boolean {
  const want = significant(query);
  if (want.length === 0) return false;
  const have = words(`${place.name} ${place.label}`);
  const close = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 6 && Math.abs(a.length - b.length) <= 4 && (a.startsWith(b) || b.startsWith(a)));
  return want.every((w) => have.some((h) => close(h, w)));
}

export function distanceMeters(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ── The day's events and trips ───────────────────────────────────────

const byStart = (a: { start: string }, b: { start: string }) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0);

/**
 * Timed events with a place that start on `date`: the calendar's own events
 * (repeating ones expanded) and subscribed ones. An event that is both
 * imported and subscribed counts once.
 */
export function eventsForDay(
  items: Iterable<Item>,
  external: Iterable<{ title: string; start: string; end: string; allDay: boolean; location: string | null }>,
  date: string,
  tz: string,
): CommuteEvent[] {
  const out: CommuteEvent[] = [];
  const add = (title: string, start: string, end: string | null, location: unknown, point: Point | null = null) => {
    const where = typeof location === 'string' ? location.trim() : '';
    if (!where || !isDateTime(start) || start.slice(0, 10) !== date) return;
    out.push({ title, start, end: end && isDateTime(end) && end > start ? end : addMinutesLocal(start, 60, tz), location: where, ...(point ? { point } : {}) });
  };
  for (const item of items) {
    if (item.type !== 'event' || !item.start || item.deletedAt || typeof item.props?.location !== 'string') continue;
    const point = geoFromProps(item.props.geo);
    for (const o of occurrencesBetween({ start: item.start, end: item.end, rrule: item.rrule, exdates: item.exdates }, date, date, tz, 50)) {
      add(item.title, o.start, o.end, item.props.location, point);
    }
  }
  for (const e of external) if (!e.allDay) add(e.title, e.start, e.end, e.location);
  const seen = new Set<string>();
  return out.filter((e) => !seen.has(`${e.start}|${fold(e.title)}`) && !!seen.add(`${e.start}|${fold(e.title)}`)).sort(byStart);
}

interface Visit {
  place: CommutePlace | null;
  first: CommuteEvent | null;
  last: CommuteEvent | null;
  end: string | null;
}

const samePlace = (a: CommutePlace | null, b: CommutePlace | null): boolean => (a === null || b === null ? a === b : distanceMeters(a, b) <= SAME_PLACE_M);

/**
 * The day's trips for events whose place is known: from home to the first
 * place (arriving `margin` minutes early), on to each new place, and back
 * home after the last event. Events at the same place in a row need no trip;
 * events at home split the day.
 */
export function buildTrips(stops: (CommuteEvent & { place: CommutePlace })[], home: Point, margin: number, tz: string): TripSpec[] {
  const chain: Visit[] = [{ place: null, first: null, last: null, end: null }];
  const push = (v: Visit) => {
    const prev = chain[chain.length - 1];
    if (!samePlace(prev.place, v.place)) return void chain.push(v);
    prev.first ??= v.first;
    if (v.last && (!prev.end || (v.end ?? '') >= prev.end)) {
      prev.last = v.last;
      prev.end = v.end;
    }
  };
  for (const stop of [...stops].sort(byStart)) {
    push({ place: distanceMeters(stop.place, home) <= AT_HOME_M ? null : stop.place, first: stop, last: stop, end: stop.end });
  }
  push({ place: null, first: null, last: null, end: null });
  const trips: TripSpec[] = [];
  for (let i = 0; i + 1 < chain.length; i++) {
    const a = chain[i];
    const b = chain[i + 1];
    trips.push({
      kind: a.place === null ? 'out' : b.place === null ? 'back' : 'between',
      from: a.place,
      to: b.place,
      arriveBy: b.first ? addMinutesLocal(b.first.start, -margin, tz) : null,
      notBefore: a.end,
      next: b.first ? { title: b.first.title, start: b.first.start } : null,
      prev: a.last && a.end ? { title: a.last.title, end: a.end } : null,
    });
  }
  return trips;
}

// ── Routing (Digitransit GraphQL) ────────────────────────────────────

/** "2026-12-08T09:10" → "2026-12-08T09:10+02:00" (Digitransit wants the offset). */
export function offsetIso(local: string, tz: string): string {
  if (!isDateTime(local)) throw new Error(`not a local date-time: ${local}`);
  return DateTime.fromMillis(localToMs(local, tz), { zone: tz }).toFormat("yyyy-MM-dd'T'HH:mmZZ");
}

const LEG_FIELDS = `mode duration distance realtimeState headsign
  start { scheduledTime estimated { time } } end { scheduledTime estimated { time } }
  from { name stop { name code platformCode } } to { name stop { name code platformCode } }
  route { shortName }`;

/** The planConnection query: up to four itineraries arriving by, or leaving after, a local time. */
export function planQuery(from: Point, to: Point, when: { arriveBy: string } | { departAfter: string }, tz: string): string {
  const at = (p: Point) => {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) throw new Error('not a coordinate');
    return `{location: {coordinate: {latitude: ${p.lat.toFixed(5)}, longitude: ${p.lon.toFixed(5)}}}}`;
  };
  const time = 'arriveBy' in when ? `latestArrival: "${offsetIso(when.arriveBy, tz)}"` : `earliestDeparture: "${offsetIso(when.departAfter, tz)}"`;
  return `{ planConnection(origin: ${at(from)}, destination: ${at(to)}, dateTime: {${time}}, first: 4) {
  routingErrors { code }
  edges { node { start end duration walkDistance numberOfTransfers legs { ${LEG_FIELDS} } } } } }`;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Digitransit's planConnection answer → itineraries, plus routing error codes when there are none. */
export function normalizePlan(json: unknown, tz: string): { itineraries: Itinerary[]; errors: string[] } {
  const conn = obj(obj(obj(json).data).planConnection);
  const errors = (Array.isArray(conn.routingErrors) ? conn.routingErrors : []).map((e) => str(obj(e).code) ?? 'ERROR');
  const itineraries: Itinerary[] = [];
  for (const edge of Array.isArray(conn.edges) ? conn.edges : []) {
    const node = obj(obj(edge).node);
    const start = str(node.start);
    const end = str(node.end);
    if (!start || !end || !Array.isArray(node.legs)) continue;
    const legs: Leg[] = [];
    for (const raw of node.legs) {
      const l = obj(raw);
      const from = obj(l.from);
      const to = obj(l.to);
      const times = (t: Json) => {
        const scheduled = str(t.scheduledTime);
        const estimated = str(obj(t.estimated).time);
        return { scheduled: scheduled ? Date.parse(scheduled) : NaN, actual: Date.parse(estimated ?? scheduled ?? '') };
      };
      const s = times(obj(l.start));
      const e = times(obj(l.end));
      if (!Number.isFinite(s.actual) || !Number.isFinite(e.actual)) continue;
      const mode = str(l.mode) ?? 'WALK';
      legs.push({
        mode,
        line: mode === 'WALK' ? null : str(obj(l.route).shortName),
        headsign: str(l.headsign),
        from: str(obj(from.stop).name) ?? str(from.name) ?? '',
        to: str(obj(to.stop).name) ?? str(to.name) ?? '',
        stopCode: str(obj(from.stop).code),
        platform: str(obj(from.stop).platformCode),
        start: msToLocal(s.actual, tz),
        end: msToLocal(e.actual, tz),
        delay: Number.isFinite(s.scheduled) ? Math.round((s.actual - s.scheduled) / 60_000) : 0,
        realtime: l.realtimeState === 'UPDATED' || !!obj(obj(l.start).estimated).time,
        minutes: Math.max(1, Math.round(num(l.duration) / 60)),
        meters: Math.round(num(l.distance)),
      });
    }
    itineraries.push({
      start: msToLocal(start, tz),
      end: msToLocal(end, tz),
      minutes: Math.max(1, Math.round(num(node.duration) / 60)),
      walkMeters: Math.round(num(node.walkDistance)),
      transfers: num(node.numberOfTransfers),
      legs,
    });
  }
  return { itineraries, errors };
}

/**
 * The itinerary to show. Arriving by a time: the latest departure that makes
 * it (no waiting around), and within two minutes of that, fewer changes.
 * Leaving after a time: the earliest arrival, and within two minutes, fewer
 * changes. `notBefore` drops itineraries that would leave too early.
 */
export function pickItinerary(list: Itinerary[], want: { arriveBy?: string | null; departAfter?: string | null; notBefore?: string | null }): Itinerary | null {
  const notBefore = want.notBefore ?? want.departAfter ?? null;
  const ok = list.filter((i) => (!want.arriveBy || i.end <= want.arriveBy) && (!notBefore || i.start >= notBefore));
  if (ok.length === 0) return null;
  const minutes = (local: string) => localToMs(local, 'UTC') / 60_000;
  const fewer = (a: Itinerary, b: Itinerary) => a.transfers - b.transfers || a.walkMeters - b.walkMeters;
  if (want.arriveBy) {
    const latest = Math.max(...ok.map((i) => minutes(i.start)));
    return ok.filter((i) => minutes(i.start) >= latest - 2).sort((a, b) => fewer(a, b) || minutes(b.start) - minutes(a.start))[0];
  }
  const earliest = Math.min(...ok.map((i) => minutes(i.end)));
  return ok.filter((i) => minutes(i.end) <= earliest + 2).sort((a, b) => fewer(a, b) || minutes(a.end) - minutes(b.end))[0];
}

/** Trips still to come: not over, and not arrived yet. */
export function tripsAhead(day: CommuteDay, nowLocal: string): Trip[] {
  return day.trips.filter((trip) => !trip.past && (trip.itinerary ? trip.itinerary.end > nowLocal : (trip.arriveBy ?? trip.notBefore ?? '') > nowLocal));
}

/**
 * Whether the Today page should move on to tomorrow's commute: once today's
 * trips are done, or when today has none and nothing still to come needs
 * explaining (events at the starting point, places not found).
 */
export function showTomorrow(today: CommuteDay, nowLocal: string): boolean {
  if (tripsAhead(today, nowLocal).length > 0) return false;
  if (today.trips.length > 0) return true;
  return ![...(today.atStart ?? []), ...today.unplaced].some((e) => (e.end ?? e.start) > nowLocal);
}

/**
 * Sisu's event titles are long ("TKT20006, Ohjelmistotuotanto,
 * Ohjelmistotuotanto, Lähiopetus 26.10.–13.12.2026 - Luennot - Luennot -
 * Exactum, B123"); the course and the kind of teaching are enough here:
 * "Ohjelmistotuotanto, Luennot". Other titles stay as they are.
 */
export function shortEventTitle(title: string): string {
  const m = /^[A-ZÅÄÖ]{2,6}-?[A-Z]{0,2}\d{2,6}[A-Z]?,\s*([^,]+?)\s*,[^]*?\s-\s(.+?)(?:\s-\s|$)/u.exec(title);
  if (!m) return title;
  // Exams name the organiser first: "MLTDK, Tietojenkäsittelytiede, Kurssikoetilaisuus (15.12.2026)".
  return `${m[1].trim()}, ${m[2].split(',').pop()!.trim()}`;
}

/** How many minutes after the event's start an itinerary arrives (0 when on time). */
export function minutesLate(itinerary: Itinerary, eventStart: string, tz: string): number {
  return Math.max(0, minutesBetween(eventStart, itinerary.end, tz));
}
