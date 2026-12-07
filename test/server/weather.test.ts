import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import { placeFromSettings, WeatherService, type Place } from '../../src/server/weather.ts';
import { openTestStore, type TestStore } from '../helpers.ts';
import { rawForecast } from '../weather-fixture.ts';

const HELSINKI: Place = { name: 'Helsinki', region: 'Uusimaa, Suomi', lat: 60.17, lon: 24.94 };
const GEOCODING = {
  results: [
    { name: 'Espoo', latitude: 60.2052, longitude: 24.6522, admin1: 'Uusimaa', country: 'Suomi' },
    { name: 'Espoo', latitude: 60.2051, longitude: 24.6521, admin1: 'Uusimaa', country: 'Suomi' },
    { name: 'Espoonlahti', latitude: 60.15054, longitude: 24.65307, admin1: 'Uusimaa', country: 'Suomi' },
    { name: 'Broken', latitude: 'x', longitude: 1 },
  ],
};

describe('weather service', () => {
  let t: TestStore;
  let clock: number;
  let urls: string[];
  let answer: () => Response;
  const fakeFetch = (async (input: string | URL | Request) => {
    urls.push(String(input));
    return answer();
  }) as typeof fetch;
  const service = () => new WeatherService({ dataDir: t.dir, tz: 'Europe/Helsinki', fetch: fakeFetch, now: () => clock });

  beforeEach(() => {
    t = openTestStore();
    clock = Date.parse('2026-12-07T05:20:00Z');
    urls = [];
    answer = () => Response.json(rawForecast());
  });
  afterEach(() => t.cleanup());

  it('checks and rounds the place from settings', () => {
    assert.deepEqual(placeFromSettings({ name: ' Espoo ', region: 'Uusimaa', lat: 60.2052, lon: '24.6522' }), { name: 'Espoo', region: 'Uusimaa', lat: 60.21, lon: 24.65 });
    assert.deepEqual(placeFromSettings({ lat: 1, lon: 2 }), { name: '1.00, 2.00', region: '', lat: 1, lon: 2 });
    for (const bad of [null, 'Helsinki', { lat: 91, lon: 0 }, { lat: 'x', lon: 1 }, { lat: null, lon: null }]) assert.equal(placeFromSettings(bad), null);
  });

  it('fetches a forecast with rounded coordinates and keeps it for half an hour', async () => {
    const weather = service();
    assert.deepEqual(await weather.report(null), { place: null, forecast: null, fetchedAt: null, error: null });
    const first = await weather.report(HELSINKI);
    assert.equal(urls.length, 1);
    const url = new URL(urls[0]);
    assert.equal(url.origin + url.pathname, 'https://api.open-meteo.com/v1/forecast');
    assert.deepEqual(
      ['latitude', 'longitude', 'timezone', 'wind_speed_unit', 'past_days', 'forecast_days'].map((k) => url.searchParams.get(k)),
      ['60.17', '24.94', 'Europe/Helsinki', 'ms', '1', '3'],
    );
    assert.match(url.searchParams.get('hourly') ?? '', /precipitation_probability/);
    assert.equal(first.error, null);
    assert.equal(first.fetchedAt, '2026-12-07T05:20:00.000Z');
    assert.equal(first.forecast?.daily.length, 4);
    assert.ok(existsSync(join(t.dir, 'weather.json')));

    clock += 29 * 60_000;
    await weather.report(HELSINKI);
    assert.equal(urls.length, 1, 'still fresh');
    clock += 2 * 60_000;
    const later = await weather.report(HELSINKI);
    assert.equal(urls.length, 2);
    assert.equal(later.fetchedAt, '2026-12-07T05:51:00.000Z');
    await weather.report({ ...HELSINKI, name: 'Espoo', lat: 60.21, lon: 24.65 });
    assert.equal(urls.length, 3, 'another place is fetched at once');
  });

  it('shares one request between simultaneous callers', async () => {
    const weather = service();
    const [a, b] = await Promise.all([weather.report(HELSINKI), weather.report(HELSINKI)]);
    assert.equal(urls.length, 1);
    assert.deepEqual(a, b);
  });

  it('keeps showing the last forecast when offline, also after a restart', async () => {
    await service().report(HELSINKI);
    clock += 60 * 60_000;
    answer = () => {
      throw new TypeError('fetch failed');
    };
    const restarted = service();
    const offline = await restarted.report(HELSINKI);
    assert.equal(offline.error, 'could not reach Open-Meteo (offline?)');
    assert.equal(offline.fetchedAt, '2026-12-07T05:20:00.000Z');
    assert.equal(offline.forecast?.current.temp, 1.6);

    answer = () => new Response('busy', { status: 503 });
    assert.equal((await restarted.report(HELSINKI)).error, 'Open-Meteo answered 503');
    answer = () => Response.json({ hello: 'world' });
    assert.equal((await restarted.report(HELSINKI)).error, 'not an Open-Meteo forecast');

    const empty = new WeatherService({ dataDir: join(t.dir, 'nowhere'), tz: 'Europe/Helsinki', fetch: fakeFetch, now: () => clock });
    assert.deepEqual(await empty.report(HELSINKI), { place: HELSINKI, forecast: null, fetchedAt: null, error: 'not an Open-Meteo forecast' });
  });

  it('searches places by name', async () => {
    const weather = service();
    assert.deepEqual(await weather.searchPlaces(' E ', 'fi'), []);
    assert.equal(urls.length, 0);
    answer = () => Response.json(GEOCODING);
    assert.deepEqual(await weather.searchPlaces('Espoo', 'fi'), [
      { name: 'Espoo', region: 'Uusimaa, Suomi', lat: 60.21, lon: 24.65 },
      { name: 'Espoonlahti', region: 'Uusimaa, Suomi', lat: 60.15, lon: 24.65 },
    ]);
    const url = new URL(urls[0]);
    assert.equal(url.origin + url.pathname, 'https://geocoding-api.open-meteo.com/v1/search');
    assert.deepEqual(['name', 'language', 'count'].map((k) => url.searchParams.get(k)), ['Espoo', 'fi', '6']);
    answer = () => Response.json({});
    assert.deepEqual(await weather.searchPlaces('Nowhere', 'en'), []);
  });

  it('works over the API, with the place kept in settings', async () => {
    const app = createApp({ store: t.store, port: 4310, weather: service() });
    const get = async (path: string) => (await app.request(`http://127.0.0.1:4310${path}`)).json() as Promise<Record<string, any>>;
    const patch = (body: unknown) =>
      app.request('http://127.0.0.1:4310/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    assert.deepEqual(await get('/api/weather'), { place: null, forecast: null, fetchedAt: null, error: null });
    await patch({ weatherPlace: { name: 'Helsinki', region: 'Uusimaa', lat: 60.16952, lon: 24.93545, extra: 'dropped' } });
    assert.deepEqual(t.store.settings().weatherPlace, { name: 'Helsinki', region: 'Uusimaa', lat: 60.17, lon: 24.94 });
    const report = await get('/api/weather');
    assert.equal(report.place.name, 'Helsinki');
    assert.equal(report.forecast.current.temp, 1.6);

    answer = () => Response.json(GEOCODING);
    assert.equal(((await get('/api/weather/places?q=Espoo&lang=fi')) as unknown as unknown[]).length, 2);
    answer = () => {
      throw new TypeError('fetch failed');
    };
    const failed = await app.request('http://127.0.0.1:4310/api/weather/places?q=Espoo');
    assert.equal(failed.status, 502);

    await patch({ weatherPlace: { lat: 'nonsense' } });
    assert.equal(t.store.settings().weatherPlace, undefined, 'an invalid place clears it');
    await patch({ weatherPlace: null });
    assert.equal((await get('/api/weather')).place, null);
  });
});
