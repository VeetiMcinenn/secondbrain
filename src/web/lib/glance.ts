// Durations as people say them, for the Today page ("2 h 30 min" / "2 t 30 min").

/** "3 h 30 min" / "3 t 30 min". */
export function durationText(totalMinutes: number, lang: 'fi' | 'en'): string {
  const total = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const hours = `${h} ${lang === 'fi' ? 't' : 'h'}`;
  if (h === 0) return `${m} min`;
  return m === 0 ? hours : `${hours} ${m} min`;
}
