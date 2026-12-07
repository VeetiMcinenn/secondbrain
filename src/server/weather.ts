// The weather behind the Today page: Open-Meteo forecasts (free, no account,
// no key) for the place chosen in Settings. Only that place's coordinates,
// rounded to two decimals (about a kilometre), are sent, and at most every
// half hour. The last forecast is kept in memory and in <data>/weather.json,
// so the Today page still shows it offline (marked as old).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeOpenMeteo, OPEN_METEO_FIELDS, type Forecast } from '../core/weather.ts';

export interface Place {
  name: string;
  /** e.g. "Uusimaa, Suomi" */
  region: string;
  lat: number;
  lon: number;
}

export interface WeatherReport {
  place: Place | null;
  forecast: Forecast | null;
  /** When the forecast was fetched (ISO), null if never. */
  fetchedAt: string | null;
  /** Why the latest fetch failed (an older forecast may still be included). */
  error: string | null;
}

export const FRESH_MS = 30 * 60_000;
export const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
export const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The place stored in settings, checked and rounded; null when unset or invalid. */
export function placeFromSettings(value: unknown): Place | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const lat = Number(v.lat);
  const lon = Number(v.lon);
  if (v.lat === null || v.lon === null || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const name = typeof v.name === 'string' && v.name.trim() ? v.name.trim().slice(0, 80) : `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
  return { name, region: typeof v.region === 'string' ? v.region.trim().slice(0, 120) : '', lat: round2(lat), lon: round2(lon) };
}

export class WeatherService {
  private readonly file: string;
  private readonly tz: string;
  private readonly fetcher: typeof fetch;
  private readonly clock: () => number;
  /** undefined until the disk copy has been read. */
  private cache: { key: string; fetchedAt: number; forecast: Forecast } | null | undefined;
  private inflight: { key: string; promise: Promise<Forecast> } | null = null;

  constructor(options: { dataDir: string; tz: string; fetch?: typeof fetch; now?: () => number }) {
    this.file = join(options.dataDir, 'weather.json');
    this.tz = options.tz;
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.clock = options.now ?? Date.now;
  }

  private keyOf(place: Place): string {
    return `${place.lat},${place.lon},${this.tz}`;
  }

  private loadCache(): void {
    if (this.cache !== undefined) return;
    this.cache = null;
    try {
      if (!existsSync(this.file)) return;
      const data = JSON.parse(readFileSync(this.file, 'utf8'));
      const f = data?.forecast;
      if (typeof data?.key === 'string' && typeof data?.fetchedAt === 'number' && f?.current && Array.isArray(f.hourly) && Array.isArray(f.daily)) {
        this.cache = { key: data.key, fetchedAt: data.fetchedAt, forecast: f };
      }
    } catch {
      // A broken copy is replaced by the next fetch.
    }
  }

  /** The forecast for a place: fresh from cache, fetched, or (offline) the last one with an error. */
  async report(place: Place | null): Promise<WeatherReport> {
    if (!place) return { place: null, forecast: null, fetchedAt: null, error: null };
    this.loadCache();
    const key = this.keyOf(place);
    const cached = this.cache && this.cache.key === key ? this.cache : null;
    if (cached && this.clock() - cached.fetchedAt < FRESH_MS) {
      return { place, forecast: cached.forecast, fetchedAt: new Date(cached.fetchedAt).toISOString(), error: null };
    }
    if (!this.inflight || this.inflight.key !== key) {
      const promise = this.fetchForecast(place, key);
      this.inflight = { key, promise };
      promise.then(
        () => this.inflight?.promise === promise && (this.inflight = null),
        () => this.inflight?.promise === promise && (this.inflight = null),
      );
    }
    try {
      const forecast = await this.inflight.promise;
      return { place, forecast, fetchedAt: new Date(this.cache?.fetchedAt ?? this.clock()).toISOString(), error: null };
    } catch (err) {
      return { place, forecast: cached?.forecast ?? null, fetchedAt: cached ? new Date(cached.fetchedAt).toISOString() : null, error: (err as Error).message };
    }
  }

  private async fetchForecast(place: Place, key: string): Promise<Forecast> {
    const params = new URLSearchParams({
      latitude: place.lat.toFixed(2),
      longitude: place.lon.toFixed(2),
      timezone: this.tz,
      wind_speed_unit: 'ms',
      past_days: '1',
      forecast_days: '3',
      ...OPEN_METEO_FIELDS,
    });
    const data = await this.getJson(`${FORECAST_URL}?${params}`);
    const forecast = normalizeOpenMeteo(data);
    this.cache = { key, fetchedAt: this.clock(), forecast };
    try {
      writeFileSync(this.file, JSON.stringify(this.cache));
    } catch {
      // The in-memory copy is enough to carry on.
    }
    return forecast;
  }

  /** Places matching a name, e.g. "Espoo" → Espoo (Uusimaa, Suomi). */
  async searchPlaces(query: string, lang: 'fi' | 'en'): Promise<Place[]> {
    const q = query.trim();
    if ([...q].length < 2) return [];
    const params = new URLSearchParams({ name: q.slice(0, 80), count: '6', language: lang, format: 'json' });
    const data = (await this.getJson(`${GEOCODING_URL}?${params}`)) as { results?: Record<string, unknown>[] };
    const out: Place[] = [];
    for (const r of data?.results ?? []) {
      const place = placeFromSettings({
        name: r.name,
        region: [r.admin1, r.country].filter((x) => typeof x === 'string' && x).join(', '),
        lat: r.latitude,
        lon: r.longitude,
      });
      if (place && !out.some((p) => p.name === place.name && p.region === place.region)) out.push(place);
    }
    return out;
  }

  private async getJson(url: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetcher(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
    } catch (err) {
      throw new Error((err as Error).name === 'TimeoutError' ? 'Open-Meteo did not answer in 15 seconds' : 'could not reach Open-Meteo (offline?)');
    }
    if (!res.ok) throw new Error(`Open-Meteo answered ${res.status}`);
    return res.json();
  }
}
