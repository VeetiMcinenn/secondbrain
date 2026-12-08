// HSL journeys for the Today page, from Digitransit (the API behind HSL's
// Journey Planner) with your own key (SECONDBRAIN_DIGITRANSIT_KEY in .env).
// Nothing is sent before a starting point is set in Settings. Then:
// - each event's place text is looked up once (address search in the HSL
//   area) and the answer kept in <data>/commute.json, so it is not sent again;
// - each trip is planned with the starting point rounded to about 50 m;
// - plans are reused for 2 minutes when the trip is near (for real-time data)
//   and 30 minutes otherwise, and the latest ones are kept on disk, so the
//   Today page can still show them offline.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AT_HOME_M,
  buildTrips,
  distanceMeters,
  isRemoteLocation,
  minutesLate,
  normalizePlan,
  pickItinerary,
  placeMatches,
  placeQueries,
  planQuery,
  roundPoint,
  type CommuteDay,
  type CommuteEvent,
  type CommuteHome,
  type CommutePlace,
  type Itinerary,
  type Point,
  type Trip,
  type TripSpec,
} from '../core/commute.ts';
import { addMinutesLocal, localToMs, msToLocal } from '../core/time.ts';

export const DIGITRANSIT_URL = 'https://api.digitransit.fi';
const ROUTER = '/routing/v2/hsl/gtfs/v1';
/** Place searches stay in the HSL area (and a little around it). */
const AREA = { 'boundary.rect.min_lat': '59.9', 'boundary.rect.max_lat': '60.6', 'boundary.rect.min_lon': '24.0', 'boundary.rect.max_lon': '25.6' };
const MINUTE = 60_000;
/** Trips starting within three hours use real-time data, so their plans are refreshed often. */
const SOON_MS = 180 * MINUTE;
const FRESH_SOON_MS = 2 * MINUTE;
const FRESH_MS = 30 * MINUTE;
/** Place text that could not be found is searched again after a day. */
const RETRY_MISSING_MS = 24 * 60 * MINUTE;
const KEEP_PLANS_MS = 2 * 24 * 60 * MINUTE;

export interface CommuteConfig {
  key: string;
  base: string;
}

export interface CommuteInfo {
  enabled: boolean;
  problem?: string;
}

export class CommuteError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'CommuteError';
    this.status = status;
  }
}

export function commuteConfigFromEnv(env: NodeJS.ProcessEnv): CommuteConfig | null {
  const key = env.SECONDBRAIN_DIGITRANSIT_KEY?.trim();
  if (!key) return null;
  return { key, base: (env.SECONDBRAIN_DIGITRANSIT_URL?.trim() || DIGITRANSIT_URL).replace(/\/+$/, '') };
}

interface Cache {
  places: Record<string, { place: CommutePlace | null; at: number }>;
  plans: Record<string, { at: number; itineraries: Itinerary[]; errors: string[] }>;
}

interface PlanResult {
  itineraries: Itinerary[];
  errors: string[];
  /** An older copy, because asking failed. */
  stale: boolean;
  failure: string | null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});

/** How a place is shown: the first line of the event's own place text ("Exactum, B123"), if short. */
function displayName(location: string, found: CommutePlace): string {
  const first = location.split(/\r?\n|\\n/)[0].replace(/\s+/g, ' ').trim();
  return first && first.length <= 48 ? first : found.name;
}

/** An event's own coordinates, named by the first part of its place text. */
function exactPlace(location: string, point: Point): CommutePlace {
  const first = location.split(/\r?\n|\\n/)[0].trim();
  return { lat: point.lat, lon: point.lon, name: first.split(',')[0].trim() || first, label: first };
}

export class CommuteService {
  private readonly config: CommuteConfig | null;
  private readonly file: string;
  private readonly tz: string;
  private readonly fetcher: typeof fetch;
  private readonly clock: () => number;
  private cache: Cache | null = null;

  constructor(config: CommuteConfig | null, options: { dataDir: string; tz: string; fetch?: typeof fetch; now?: () => number }) {
    this.config = config;
    this.file = join(options.dataDir, 'commute.json');
    this.tz = options.tz;
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.clock = options.now ?? Date.now;
  }

  info(): CommuteInfo {
    return this.config ? { enabled: true } : { enabled: false, problem: 'SECONDBRAIN_DIGITRANSIT_KEY is not set' };
  }

  /** Addresses and places matching what is typed, for choosing the starting point. */
  async searchPlaces(query: string, lang: 'fi' | 'en'): Promise<CommuteHome[]> {
    const q = query.trim();
    if ([...q].length < 3) return [];
    const params = new URLSearchParams({ text: q.slice(0, 100), lang, 'focus.point.lat': '60.17', 'focus.point.lon': '24.94', ...AREA });
    const out: CommuteHome[] = [];
    for (const f of await this.features('/geocoding/v1/autocomplete', params)) {
      if (!out.some((p) => p.label === f.label)) out.push({ label: f.label, lat: f.lat, lon: f.lon });
    }
    return out.slice(0, 6);
  }

  /** The trips a day's events need, planned. Failures are reported in `error`; older plans are kept. */
  async day(date: string, events: CommuteEvent[], home: CommuteHome, margin: number): Promise<CommuteDay> {
    const failures: string[] = [];
    // A place picked from the suggestions has exact coordinates: no search needed.
    const located = events.filter((e) => e.point || !isRemoteLocation(e.location));
    const places = new Map<string, CommutePlace | null | undefined>();
    for (const location of new Set(located.filter((e) => !e.point).map((e) => e.location))) {
      try {
        places.set(location, await this.findPlace(location, home));
      } catch (err) {
        places.set(location, undefined); // unknown for now (offline): neither placed nor "not found"
        failures.push((err as Error).message);
      }
    }
    const stops: (CommuteEvent & { place: CommutePlace })[] = [];
    const unplaced: CommuteEvent[] = [];
    const atStart: CommuteEvent[] = [];
    for (const e of located) {
      const place = e.point ? exactPlace(e.location, e.point) : places.get(e.location);
      if (place) {
        stops.push({ ...e, place: { ...place, name: displayName(e.location, place) } });
        if (distanceMeters(place, home) <= AT_HOME_M) atStart.push(e);
      } else if (place === null) unplaced.push(e);
    }
    const trips = await Promise.all(buildTrips(stops, home, margin, this.tz).map((spec) => this.planTrip(spec, home, failures)));
    this.save();
    return { date, home: { label: home.label }, trips, unplaced, atStart, fetchedAt: new Date(this.clock()).toISOString(), error: failures[0] ?? null };
  }

  private async planTrip(spec: TripSpec, home: Point, failures: string[]): Promise<Trip> {
    const trip: Trip = { ...spec, itinerary: null, lateBy: 0, past: false, error: null, stale: false };
    const nowLocal = msToLocal(this.clock(), this.tz);
    // Over: past the time to be there, or well after leaving the last event.
    const over = spec.arriveBy ?? (spec.notBefore ? addMinutesLocal(spec.notBefore, 90, this.tz) : null);
    if (over && over <= nowLocal) return { ...trip, past: true };
    // About 50 m is precise enough for the walk to the stop.
    const start = roundPoint(home, 3);
    const from = spec.from ?? start;
    const to = spec.to ?? start;
    // Nobody can leave in the past.
    const notBefore = spec.notBefore && spec.notBefore > nowLocal ? spec.notBefore : nowLocal;
    const use = (plan: PlanResult) => {
      if (plan.failure) failures.push(plan.failure);
      trip.stale = plan.stale;
      return plan;
    };
    try {
      if (spec.arriveBy) {
        const plan = use(await this.plan(from, to, { arriveBy: spec.arriveBy }));
        trip.itinerary = pickItinerary(plan.itineraries, { arriveBy: spec.arriveBy, notBefore });
        trip.error = plan.errors[0] ?? null;
      }
      if (!trip.itinerary) {
        // Going home, or too late to make it in time: the first connection after.
        const plan = use(await this.plan(from, to, { departAfter: notBefore }));
        trip.itinerary = pickItinerary(plan.itineraries, { departAfter: notBefore });
        trip.error = plan.errors[0] ?? trip.error ?? 'NO_TRANSIT_CONNECTION';
        if (trip.itinerary && spec.next) trip.lateBy = minutesLate(trip.itinerary, spec.next.start, this.tz);
      }
    } catch (err) {
      failures.push((err as Error).message);
      trip.error = 'UNAVAILABLE';
    }
    if (trip.itinerary) trip.error = null;
    return trip;
  }

  private async plan(from: Point, to: Point, when: { arriveBy: string } | { departAfter: string }): Promise<PlanResult> {
    const time = 'arriveBy' in when ? when.arriveBy : when.departAfter;
    const key = `${from.lat.toFixed(5)},${from.lon.toFixed(5)}>${to.lat.toFixed(5)},${to.lon.toFixed(5)}@${'arriveBy' in when ? 'by' : 'after'}${time}`;
    const now = this.clock();
    const cache = this.load();
    const cached = cache.plans[key];
    const fresh = localToMs(time, this.tz) - now < SOON_MS ? FRESH_SOON_MS : FRESH_MS;
    if (cached && now - cached.at < fresh) return { itineraries: cached.itineraries, errors: cached.errors, stale: false, failure: null };
    try {
      const { itineraries, errors } = normalizePlan(await this.graphql(planQuery(from, to, when, this.tz)), this.tz);
      cache.plans[key] = { at: now, itineraries, errors };
      return { itineraries, errors, stale: false, failure: null };
    } catch (err) {
      if (!cached) throw err;
      return { itineraries: cached.itineraries, errors: cached.errors, stale: true, failure: (err as Error).message };
    }
  }

  /** The place for an event's place text: from the cache, or found with a few address searches. */
  private async findPlace(location: string, home: Point): Promise<CommutePlace | null> {
    const cache = this.load();
    const known = cache.places[location];
    const now = this.clock();
    if (known && (known.place || now - known.at < RETRY_MISSING_MS)) return known.place;
    // The focus only orders equal matches by distance: a kilometre is precise enough.
    const focus = roundPoint(home, 2);
    let found: CommutePlace | null = null;
    for (const query of placeQueries(location)) {
      const params = new URLSearchParams({ text: query, size: '5', lang: 'fi', 'focus.point.lat': String(focus.lat), 'focus.point.lon': String(focus.lon), ...AREA });
      found = (await this.features('/geocoding/v1/search', params)).find((p) => placeMatches(query, p)) ?? null;
      if (found) break;
    }
    cache.places[location] = { place: found, at: now };
    return found;
  }

  private async features(path: string, params: URLSearchParams): Promise<CommutePlace[]> {
    const data = obj(await this.request(`${this.config?.base ?? DIGITRANSIT_URL}${path}?${params}`));
    const out: CommutePlace[] = [];
    for (const f of Array.isArray(data.features) ? data.features : []) {
      const coordinates = obj(obj(f).geometry).coordinates;
      const props = obj(obj(f).properties);
      const lon = Number(Array.isArray(coordinates) ? coordinates[0] : NaN);
      const lat = Number(Array.isArray(coordinates) ? coordinates[1] : NaN);
      const name = typeof props.name === 'string' ? props.name : '';
      const label = typeof props.label === 'string' && props.label ? props.label : name;
      if (Number.isFinite(lat) && Number.isFinite(lon) && label) out.push({ name: name || label, label, lat, lon });
    }
    return out;
  }

  private async graphql(query: string): Promise<unknown> {
    const json = obj(await this.request(`${this.config?.base ?? DIGITRANSIT_URL}${ROUTER}`, JSON.stringify({ query })));
    const errors = Array.isArray(json.errors) ? json.errors : [];
    if (errors.length > 0) throw new CommuteError(`Digitransit could not plan the trip: ${String(obj(errors[0]).message ?? 'unknown error')}`);
    return json;
  }

  /** GET (or POST with a JSON body) with the key; failures become messages fit to show. */
  private async request(url: string, body?: string): Promise<unknown> {
    if (!this.config) throw new CommuteError('Commute planning is off: SECONDBRAIN_DIGITRANSIT_KEY is not set', 503);
    let res: Response;
    try {
      res = await this.fetcher(url, {
        method: body === undefined ? 'GET' : 'POST',
        body,
        headers: { accept: 'application/json', 'digitransit-subscription-key': this.config.key, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new CommuteError((err as Error).name === 'TimeoutError' ? 'Digitransit did not answer in 15 seconds' : 'could not reach Digitransit (offline?)');
    }
    if (res.status === 401 || res.status === 403) throw new CommuteError(`Digitransit refused the request (HTTP ${res.status}): check SECONDBRAIN_DIGITRANSIT_KEY in .env`);
    if (res.status === 429) throw new CommuteError('Too many requests to Digitransit; try again in a minute', 429);
    if (!res.ok) throw new CommuteError(`Digitransit answered ${res.status}`);
    try {
      return await res.json();
    } catch {
      throw new CommuteError('Digitransit sent an answer that is not JSON');
    }
  }

  private load(): Cache {
    if (this.cache) return this.cache;
    this.cache = { places: {}, plans: {} };
    try {
      if (existsSync(this.file)) {
        const data = obj(JSON.parse(readFileSync(this.file, 'utf8')));
        this.cache.places = obj(data.places) as Cache['places'];
        this.cache.plans = obj(data.plans) as Cache['plans'];
      }
    } catch {
      // A broken copy is rebuilt as places are looked up again.
    }
    return this.cache;
  }

  private save(): void {
    const cache = this.load();
    const cutoff = this.clock() - KEEP_PLANS_MS;
    for (const [key, plan] of Object.entries(cache.plans)) if (!(plan.at >= cutoff)) delete cache.plans[key];
    try {
      writeFileSync(this.file, JSON.stringify(cache));
    } catch {
      // The in-memory copy is enough to carry on.
    }
  }
}
