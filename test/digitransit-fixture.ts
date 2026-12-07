// A fake Digitransit for tests: address searches answered from a small table
// of public places, and journey plans made up relative to the time asked for
// (walk, bus 55, walk), in the shape the real API answers. Records requests.
import { fold } from '../src/core/commute.ts';

export interface FakePlace {
  name: string;
  label: string;
  lat: number;
  lon: number;
  layer?: string;
}

export const PLACES: Record<string, FakePlace[]> = {
  exactum: [
    { name: 'Exactum', label: 'Exactum, Pietari Kalmin katu 5, Helsinki', lat: 60.20471, lon: 24.96211 },
    { name: 'UniCafe Exactum', label: 'UniCafe Exactum, Pietari Kalmin katu 5, Helsinki', lat: 60.20442, lon: 24.96182 },
  ],
  physicum: [{ name: 'Physicum', label: 'Physicum, Gustaf Hällströmin katu 2, Helsinki', lat: 60.20509, lon: 24.96276 }],
  porthania: [{ name: 'Porthania', label: 'Porthania, Yliopistonkatu 3, Helsinki', lat: 60.17012, lon: 24.94853 }],
  'cafe regatta': [{ name: 'Cafe Regatta', label: 'Cafe Regatta, Merikannontie 8, Helsinki', lat: 60.18024, lon: 24.91183 }],
  kalevankatu: [{ name: 'Kalevankatu', label: 'Kalevankatu, Helsinki', lat: 60.16801, lon: 24.93992, layer: 'street' }],
  // Address search always finds something: a wrong match for a room name.
  'sali 2': [{ name: 'Salinmetsä 2', label: 'Salinmetsä 2, Lohja', lat: 60.28411, lon: 24.18372, layer: 'address' }],
  'hammaslaakari': [{ name: 'Kaikukadun hammaslääkärit', label: 'Kaikukadun hammaslääkärit, Kaikukatu 2, Helsinki', lat: 60.18311, lon: 24.95892 }],
};

export const HOME_SEARCH: FakePlace[] = [
  { name: 'Kotikatu 1', label: 'Kotikatu 1, Helsinki', lat: 60.17934, lon: 24.95211, layer: 'address' },
  { name: 'Kotikatu 1', label: 'Kotikatu 1, Helsinki', lat: 60.17934, lon: 24.95211, layer: 'address' },
  { name: 'Kotikatu', label: 'Kotikatu, Helsinki', lat: 60.17901, lon: 24.95102, layer: 'street' },
];

const feature = (p: FakePlace) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
  properties: { name: p.name, label: p.label, layer: p.layer ?? 'venue', source: 'openstreetmap', confidence: 1 },
});

/** Winter time only (+02:00): the tests plan December days. */
export const iso = (ms: number): string => `${new Date(ms + 2 * 3_600_000).toISOString().slice(0, 19)}+02:00`;

export interface NodeOptions {
  line?: string;
  walkBefore?: number;
  ride?: number;
  walkAfter?: number;
  transfers?: number;
  /** Real-time delay of the bus in minutes (null: no real-time data). */
  delay?: number | null;
}

/** One planConnection itinerary leaving at `startMs`: a walk, a bus ride and a walk. */
export function itineraryNode(startMs: number, o: NodeOptions = {}) {
  const { line = '55', walkBefore = 4, ride = 15, walkAfter = 3, transfers = 0, delay = null } = o;
  const min = 60_000;
  const busStart = startMs + walkBefore * min;
  const busEnd = busStart + ride * min;
  const late = (delay ?? 0) * min;
  const end = busEnd + late + walkAfter * min;
  const time = (ms: number, realtime: boolean) => ({ scheduledTime: iso(ms), estimated: realtime && delay !== null ? { time: iso(ms + late) } : null });
  return {
    start: iso(startMs + late),
    end: iso(end),
    duration: (end - startMs - late) / 1000,
    walkDistance: (walkBefore + walkAfter) * 80,
    numberOfTransfers: transfers,
    legs: [
      { mode: 'WALK', duration: walkBefore * 60, distance: walkBefore * 80, realtimeState: null, headsign: null, start: time(startMs, false), end: time(busStart, false), from: { name: 'Origin', stop: null }, to: { name: 'Hakaniemi', stop: { name: 'Hakaniemi', code: 'H2093', platformCode: null } }, route: null },
      { mode: 'BUS', duration: ride * 60, distance: 4400, realtimeState: delay === null ? 'SCHEDULED' : 'UPDATED', headsign: 'Kumpulan kampus', start: time(busStart, true), end: time(busEnd, true), from: { name: 'Hakaniemi', stop: { name: 'Hakaniemi', code: 'H2093', platformCode: '3' } }, to: { name: 'Kumpulan kampus', stop: { name: 'Kumpulan kampus', code: 'H3029', platformCode: null } }, route: { shortName: line } },
      { mode: 'WALK', duration: walkAfter * 60, distance: walkAfter * 80, realtimeState: null, headsign: null, start: time(busEnd + late, false), end: time(end, false), from: { name: 'Kumpulan kampus', stop: { name: 'Kumpulan kampus', code: 'H3029', platformCode: null } }, to: { name: 'Destination', stop: null }, route: null },
    ],
  };
}

export const planResponse = (nodes: unknown[], routingErrors: string[] = []) => ({
  data: { planConnection: { routingErrors: routingErrors.map((code) => ({ code })), edges: nodes.map((node) => ({ node })) } },
});

export interface FakeCall {
  url: URL;
  method: string;
  headers: Record<string, string>;
  /** The GraphQL query (routing requests). */
  query: string | null;
}

/** Itineraries of 22 minutes: arriving by a time, the last ones before it; leaving after it, the next ones. */
export function defaultPlan(query: string): unknown {
  const arrive = /latestArrival: "([^"]+)"/.exec(query)?.[1];
  const depart = /earliestDeparture: "([^"]+)"/.exec(query)?.[1];
  const min = 60_000;
  if (arrive) {
    const t = Date.parse(arrive);
    return planResponse([itineraryNode(t - 24 * min), itineraryNode(t - 31 * min), itineraryNode(t - 38 * min)]);
  }
  const t = Date.parse(depart!);
  return planResponse([itineraryNode(t + 1 * min), itineraryNode(t + 8 * min), itineraryNode(t + 15 * min)]);
}

export function fakeDigitransit(
  options: {
    key?: string;
    plan?: (query: string) => unknown;
    fail?: (call: FakeCall) => Response | Error | undefined;
  } = {},
) {
  const calls: FakeCall[] = [];
  const fetcher = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { query?: string }) : null;
    const call: FakeCall = { url, method: init?.method ?? 'GET', headers, query: body?.query ?? null };
    calls.push(call);
    const forced = options.fail?.(call);
    if (forced instanceof Error) throw forced;
    if (forced) return forced;
    if (headers['digitransit-subscription-key'] !== (options.key ?? 'test-key-not-real')) return new Response('{"message":"Access denied"}', { status: 401 });
    if (url.pathname === '/geocoding/v1/search') return Response.json({ type: 'FeatureCollection', features: (PLACES[fold(url.searchParams.get('text') ?? '')] ?? []).map(feature) });
    if (url.pathname === '/geocoding/v1/autocomplete') return Response.json({ type: 'FeatureCollection', features: HOME_SEARCH.map(feature) });
    if (url.pathname === '/routing/v2/hsl/gtfs/v1' && call.method === 'POST' && call.query) return Response.json((options.plan ?? defaultPlan)(call.query));
    return new Response('not found', { status: 404 });
  };
  return { fetch: fetcher as typeof fetch, calls };
}
