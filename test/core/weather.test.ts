import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { easterSunday, finnishHolidays, holidayOn, nextHoliday } from '../../src/core/holidays.ts';
import { condition, formatTemp, normalizeOpenMeteo, summarizeWeather, weatherEmoji } from '../../src/core/weather.ts';
import { rawForecast } from '../weather-fixture.ts';

const NOW = '2026-12-07T07:20';
const summary = (options: Parameters<typeof rawForecast>[0] = {}, now = NOW) => summarizeWeather(normalizeOpenMeteo(rawForecast(options)), now);

describe('weather', () => {
  it('reads an Open-Meteo response and rejects anything else', () => {
    const f = normalizeOpenMeteo(rawForecast({ hour: (t) => (t.startsWith('2026-12-09T2') ? { temperature_2m: null } : {}) }));
    assert.equal(f.hourly.length, 96 - 4, 'hours without a temperature are dropped');
    assert.equal(f.daily.length, 4);
    assert.deepEqual(f.current, { time: '2026-12-07T07:15', temp: 1.6, feels: -2.4, code: 3, wind: 5.2, gust: 9.8, precip: 0, isDay: false });
    assert.deepEqual(f.daily[1], {
      date: '2026-12-07',
      code: 3,
      max: 5,
      min: 1,
      precipSum: 0,
      precipProbMax: 10,
      sunrise: '2026-12-07T09:06',
      sunset: '2026-12-07T15:15',
      daylight: 22_050,
      windMax: 7,
    });
    assert.throws(() => normalizeOpenMeteo({}), /not an Open-Meteo forecast/);
    assert.throws(() => normalizeOpenMeteo({ ...rawForecast(), current: { time: 'soon' } }), /no current weather/);
  });

  it('names codes, picks emoji and formats temperatures', () => {
    assert.deepEqual([condition(0), condition(3), condition(66), condition(86), condition(99), condition(4)], [
      'clear',
      'overcast',
      'freezingRain',
      'snowShowers',
      'thunderHail',
      'unknown',
    ]);
    assert.deepEqual([weatherEmoji(0, true), weatherEmoji(0, false), weatherEmoji(73), weatherEmoji(95)], ['☀️', '🌙', '🌨️', '⛈️']);
    assert.deepEqual([formatTemp(-0.4), formatTemp(-3.6), formatTemp(12.5), formatTemp(0)], ['0°', '−4°', '13°', '0°']);
  });

  it('summarizes now, the next hours, today, tomorrow and daylight', () => {
    const w = summary();
    assert.deepEqual(w.now, { time: '2026-12-07T07:15', temp: 1.6, feels: -2.4, code: 3, isDay: false, wind: 5.2, gust: 9.8 });
    assert.deepEqual(
      w.hours.map((h) => h.time.slice(11)),
      ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'],
    );
    assert.equal(w.today?.date, '2026-12-07');
    assert.equal(w.tomorrow?.date, '2026-12-08');
    assert.deepEqual(w.sun, { rise: '2026-12-07T09:06', set: '2026-12-07T15:15', daylight: 22_050, change: -150, polar: null });
    assert.deepEqual(w.hints, [{ key: 'dry' }]);
  });

  it('uses the hourly forecast when the current weather is old (offline)', () => {
    const w = summary({ current: { time: '2026-12-06T20:00', temperature_2m: 9 }, hour: (t) => (t === '2026-12-07T07:00' ? { temperature_2m: -4, apparent_temperature: -9 } : {}) });
    assert.deepEqual([w.now.time, w.now.temp, w.now.feels], ['2026-12-07T07:00', -4, -9]);
  });

  it('says when rain or snow is likely, and whether it has started', () => {
    const wet = (from: number, to: number, code = 61) => (t: string) =>
      t.startsWith('2026-12-07') && Number(t.slice(11, 13)) >= from && Number(t.slice(11, 13)) <= to ? { weather_code: code, precipitation_probability: 70, precipitation: 0.6 } : {};
    assert.deepEqual(summary({ hour: wet(15, 17) }).hints, [{ key: 'rain', from: '2026-12-07T15:00', to: '2026-12-07T18:00' }]);
    assert.deepEqual(summary({ hour: wet(15, 17, 73) }).hints, [{ key: 'snow', from: '2026-12-07T15:00', to: '2026-12-07T18:00' }]);
    assert.deepEqual(summary({ hour: wet(6, 9) }).hints, [{ key: 'rainNow', from: '2026-12-07T07:00', to: '2026-12-07T10:00' }]);
    // A low chance does not count, and neither does rain after the next twelve hours.
    assert.deepEqual(summary({ hour: (t) => (t === '2026-12-07T12:00' ? { weather_code: 61, precipitation_probability: 30, precipitation: 0.1 } : {}) }).hints, [{ key: 'dry' }]);
    assert.deepEqual(summary({ hour: wet(20, 22) }).hints, [{ key: 'dry' }]);
  });

  it('puts the most important warnings first, at most two', () => {
    const w = summary({
      hour: (t) =>
        t === '2026-12-07T12:00'
          ? { weather_code: 66, precipitation_probability: 80, precipitation: 1, wind_speed_10m: 12, apparent_temperature: -18 }
          : t === '2026-12-07T16:00'
            ? { weather_code: 95, precipitation_probability: 60, precipitation: 2 }
            : {},
    });
    assert.deepEqual(
      w.hints.map((h) => h.key),
      ['slippery', 'thunder'],
    );
    assert.deepEqual(summary({ hour: (t) => (t === '2026-12-07T13:00' ? { apparent_temperature: -18.4 } : {}) }).hints, [{ key: 'cold', value: -18 }]);
    assert.deepEqual(summary({ hour: (t) => (t === '2026-12-07T13:00' ? { wind_speed_10m: 12.4 } : {}) }).hints, [{ key: 'windy', value: 12 }]);
    assert.deepEqual(summary({ day: (d) => (d === '2026-12-07' ? { temperature_2m_max: 28.2 } : {}) }).hints, [{ key: 'hot', value: 28 }]);
  });

  it('knows polar night and midnight sun', () => {
    assert.equal(summary({ day: () => ({ daylight_duration: 0, sunrise: null, sunset: null }) }).sun?.polar, 'night');
    assert.equal(summary({ day: () => ({ daylight_duration: 86_400 }) }).sun?.polar, 'day');
  });
});

describe('Finnish holidays', () => {
  it('finds Easter', () => {
    assert.deepEqual(
      [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027].map(easterSunday),
      ['2019-04-21', '2020-04-12', '2021-04-04', '2022-04-17', '2023-04-09', '2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28'],
    );
  });

  it('lists the holidays of a year, including the weekday-based ones', () => {
    const y2026 = Object.fromEntries(finnishHolidays(2026).map((h) => [h.key, h.date]));
    assert.equal(finnishHolidays(2026).length, 15);
    assert.deepEqual(
      [y2026.goodFriday, y2026.easterMonday, y2026.ascension, y2026.pentecost, y2026.midsummerEve, y2026.midsummer, y2026.allSaints, y2026.independence],
      ['2026-04-03', '2026-04-06', '2026-05-14', '2026-05-24', '2026-06-19', '2026-06-20', '2026-10-31', '2026-12-06'],
    );
    const y2027 = Object.fromEntries(finnishHolidays(2027).map((h) => [h.key, h.date]));
    assert.deepEqual([y2027.midsummerEve, y2027.midsummer, y2027.allSaints], ['2027-06-25', '2027-06-26', '2027-11-06']);
    const dates = finnishHolidays(2026).map((h) => h.date);
    assert.deepEqual(dates, [...dates].sort());
  });

  it('tells today and the next one', () => {
    assert.equal(holidayOn('2026-12-06'), 'independence');
    assert.equal(holidayOn('2026-12-07'), null);
    assert.equal(nextHoliday('2026-12-07', 14), null);
    assert.deepEqual(nextHoliday('2026-12-07', 30), { date: '2026-12-24', key: 'christmasEve' });
    assert.deepEqual(nextHoliday('2026-12-27', 7), { date: '2027-01-01', key: 'newYear' });
  });
});
