// Sunrise and sunset, computed on the device (no network): the sunrise
// equation with refraction (−0.833°), good to a minute or two at Helsinki's
// latitude. Used by the Daylight and Aurora styles.

export interface SunTimes {
  /** Sunrise and sunset as epoch ms; null when the sun doesn't rise or set that day. */
  rise: number | null;
  set: number | null;
  /** 'day': the sun never sets (midnight sun); 'night': it never rises (kaamos). */
  polar: 'day' | 'night' | null;
}

/** Fallback place when none is set: central Helsinki. */
export const HELSINKI = { lat: 60.17, lon: 24.94 };

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const J1970 = 2440587.5;
const J2000 = 2451545;

/** Sun times for a calendar date ('YYYY-MM-DD') at a place. */
export function sunTimes(date: string, lat: number, lon: number): SunTimes {
  const noonUtc = Date.parse(`${date}T12:00:00Z`);
  // Days since J2000, for the local solar noon nearest to that date.
  const n = Math.round(noonUtc / DAY_MS + J1970 - J2000 - 0.0008 + lon / 360);
  const jStar = n - lon / 360;
  const m = (357.5291 + 0.98560028 * jStar) % 360;
  const c = 1.9148 * Math.sin(m * RAD) + 0.02 * Math.sin(2 * m * RAD) + 0.0003 * Math.sin(3 * m * RAD);
  const lambda = (m + c + 180 + 102.9372) % 360;
  const transit = J2000 + jStar + 0.0053 * Math.sin(m * RAD) - 0.0069 * Math.sin(2 * lambda * RAD);
  const sinDec = Math.sin(lambda * RAD) * Math.sin(23.4397 * RAD);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosOmega = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinDec) / (Math.cos(lat * RAD) * cosDec);
  if (cosOmega > 1) return { rise: null, set: null, polar: 'night' };
  if (cosOmega < -1) return { rise: null, set: null, polar: 'day' };
  const omega = Math.acos(cosOmega) / RAD;
  const toMs = (j: number) => Math.round((j - J1970) * DAY_MS);
  return { rise: toMs(transit - omega / 360), set: toMs(transit + omega / 360), polar: null };
}

/** Is the sun up at this moment? */
export function sunUp(sun: SunTimes, now: number): boolean {
  if (sun.polar) return sun.polar === 'day';
  return now >= (sun.rise as number) && now < (sun.set as number);
}

/** Minutes of daylight (0 in polar night, 1440 under the midnight sun). */
export function daylightMinutes(sun: SunTimes): number {
  if (sun.polar) return sun.polar === 'day' ? 1440 : 0;
  return Math.round(((sun.set as number) - (sun.rise as number)) / 60_000);
}
