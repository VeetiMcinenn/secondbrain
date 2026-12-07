// A made-up Open-Meteo response for the weather tests.
interface HourFields {
  temperature_2m: number | null;
  apparent_temperature: number;
  weather_code: number;
  precipitation_probability: number | null;
  precipitation: number;
  wind_speed_10m: number;
  is_day: number;
}

/** An Open-Meteo-shaped response for 6.–9.12.2026, overcast and dry unless changed. */
export function rawForecast(
  options: { current?: Record<string, unknown>; hour?: (time: string) => Partial<HourFields>; day?: (date: string) => Record<string, unknown> } = {},
) {
  const dates = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'];
  const times = dates.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, '0')}:00`));
  const hours = times.map((time) => {
    const h = Number(time.slice(11, 13));
    return {
      temperature_2m: 2,
      apparent_temperature: -1,
      weather_code: 3,
      precipitation_probability: 10,
      precipitation: 0,
      wind_speed_10m: 4,
      is_day: h >= 9 && h < 15 ? 1 : 0,
      ...options.hour?.(time),
    } as HourFields;
  });
  const days = dates.map((date, i) => ({
    weather_code: 3,
    temperature_2m_max: 5,
    temperature_2m_min: 1,
    precipitation_sum: 0,
    precipitation_probability_max: 10,
    sunrise: `${date}T09:0${5 + i}`,
    sunset: `${date}T15:1${6 - i}`,
    daylight_duration: 22_200 - 150 * i,
    wind_speed_10m_max: 7,
    ...options.day?.(date),
  }));
  const column = <T,>(rows: T[], key: keyof T) => rows.map((r) => r[key]);
  return {
    latitude: 60.17,
    longitude: 24.94,
    timezone: 'Europe/Helsinki',
    current: {
      time: '2026-12-07T07:15',
      interval: 900,
      temperature_2m: 1.6,
      apparent_temperature: -2.4,
      weather_code: 3,
      wind_speed_10m: 5.2,
      wind_gusts_10m: 9.8,
      precipitation: 0,
      is_day: 0,
      ...options.current,
    },
    hourly: {
      time: times,
      ...Object.fromEntries((Object.keys(hours[0]) as (keyof HourFields)[]).map((k) => [k, column(hours, k)])),
    },
    daily: {
      time: dates,
      ...Object.fromEntries((Object.keys(days[0]) as (keyof (typeof days)[0])[]).map((k) => [k, column(days, k)])),
    },
  };
}
