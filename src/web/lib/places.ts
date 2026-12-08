// Place suggestions from your own calendar: the places of earlier events,
// newest first, so "Exa" finds "Exactum, Pietari Kalmin katu 5, Helsinki"
// without any network. A place picked from the HSL search before keeps its
// coordinates (props.geo) when reused.
import { fold, geoFromProps } from '../../core/commute.ts';
import type { Item } from '../../core/types.ts';

export interface PlaceSuggestion {
  label: string;
  /** "lat,lon" when the place has exact coordinates. */
  geo: string | null;
  source: 'recent' | 'hsl';
}

export function recentPlaces(items: Iterable<Item>, query: string, limit = 5): PlaceSuggestion[] {
  const q = fold(query.trim());
  if (!q) return [];
  const byPlace = new Map<string, { label: string; geo: string | null; at: string }>();
  for (const item of items) {
    if (item.type !== 'event' || item.deletedAt) continue;
    const label = typeof item.props.location === 'string' ? item.props.location.split(/\r?\n/)[0].trim() : '';
    if (!label || !fold(label).includes(q)) continue;
    const geo = geoFromProps(item.props.geo) ? (item.props.geo as string).trim() : null;
    const key = fold(label);
    const known = byPlace.get(key);
    // The newest use names it; coordinates from any use are kept.
    if (!known) byPlace.set(key, { label, geo, at: item.updatedAt });
    else {
      if (item.updatedAt > known.at) Object.assign(known, { label, at: item.updatedAt });
      known.geo ??= geo;
    }
  }
  return [...byPlace.values()]
    .sort((a, b) => {
      // Places that start with what was typed come first, then the newest.
      const as = fold(a.label).startsWith(q) ? 0 : 1;
      const bs = fold(b.label).startsWith(q) ? 0 : 1;
      return as - bs || b.at.localeCompare(a.at);
    })
    .slice(0, limit)
    .map((p) => ({ label: p.label, geo: p.geo, source: 'recent' as const }));
}

/** Recent places first, then HSL results that are not already listed. */
export function mergeSuggestions(recent: PlaceSuggestion[], hsl: PlaceSuggestion[], limit = 8): PlaceSuggestion[] {
  const seen = new Set(recent.map((p) => fold(p.label)));
  return [...recent, ...hsl.filter((p) => !seen.has(fold(p.label)) && !!seen.add(fold(p.label)))].slice(0, limit);
}
