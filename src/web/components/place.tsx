// The place field of an event, with suggestions as you type: places of your
// earlier events (no network), and HSL's address search when commute
// planning is on (only what you type is sent). Picking a suggestion also
// saves the exact coordinates (props.geo), so the commute plan goes straight
// there instead of guessing from the text.
import { useEffect, useMemo, useState } from 'react';
import { geoText } from '../../core/commute.ts';
import { api } from '../app/api.ts';
import { useI18n } from '../app/i18n.ts';
import { useStore } from '../app/store.ts';
import { mergeSuggestions, recentPlaces, type PlaceSuggestion } from '../lib/places.ts';
import { Icon } from './Icon.tsx';

export interface PlaceValue {
  location: string;
  /** "lat,lon", or null when the place is only text. */
  geo: string | null;
}

interface Props {
  value: PlaceValue;
  /** Picking a suggestion gives its coordinates; typing keeps them only while the picked text stays at the start. */
  onChange: (value: PlaceValue, picked: boolean) => void;
  /** Enter while no suggestion is highlighted. */
  onEnter?: () => void;
  onBlur?: () => void;
  className?: string;
  label?: string;
}

export function PlaceInput({ value, onChange, onEnter, onBlur, className, label }: Props) {
  const s = useStore();
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [hsl, setHsl] = useState<PlaceSuggestion[]>([]);
  // The text the coordinates belong to: adding a room after it keeps them.
  const [anchor, setAnchor] = useState<string | null>(value.geo ? value.location.trim() : null);
  useEffect(() => {
    if (!value.geo) setAnchor(null);
    else setAnchor((a) => a ?? value.location.trim());
  }, [value.geo]);
  const query = value.location.trim();
  const searchHsl = open && s.commute.enabled && [...query].length >= 3;

  useEffect(() => {
    if (!searchHsl) {
      setHsl([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      api<{ label: string; lat: number; lon: number }[]>('GET', `/api/commute/places?q=${encodeURIComponent(query)}&lang=${lang}`).then(
        (list) => alive && setHsl(list.map((p) => ({ label: p.label, geo: geoText(p), source: 'hsl' }))),
        () => alive && setHsl([]), // offline or no key: the recent places still work
      );
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [searchHsl, query, lang]);

  const recent = useMemo(() => (open ? recentPlaces(s.items.values(), query) : []), [open, query, s.version]);
  const list = open ? mergeSuggestions(recent, hsl) : [];

  const pick = (p: PlaceSuggestion): void => {
    setAnchor(p.geo ? p.label : null);
    onChange({ location: p.label, geo: p.geo }, true);
    setOpen(false);
    setActive(-1);
  };

  return (
    <div className={`place-input ${className ?? ''}`}>
      <Icon name="pin" size={14} />
      <input
        type="text"
        value={value.location}
        placeholder={t('place.placeholder')}
        aria-label={label ?? t('item.props.location')}
        aria-expanded={list.length > 0}
        aria-autocomplete="list"
        autoComplete="off"
        onChange={(e) => {
          const text = e.target.value;
          const keep = value.geo && anchor && text.trim().startsWith(anchor);
          onChange({ location: text, geo: keep ? value.geo : null }, false);
          setOpen(true);
          setActive(-1);
        }}
        onBlur={() => {
          setOpen(false);
          onBlur?.();
        }}
        onKeyDown={(e) => {
          if (list.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % list.length : (i <= 0 ? list.length : i) - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (list.length > 0 && active >= 0) pick(list[active]);
            else onEnter?.();
          } else if (e.key === 'Escape' && list.length > 0) {
            e.preventDefault();
            e.stopPropagation(); // close the suggestions, not the dialog
            setOpen(false);
          }
        }}
      />
      {value.geo && (
        <span className="place-exact" title={t('place.exactHelp')}>
          {t('place.exact')}
        </span>
      )}
      {list.length > 0 && (
        <ul className="place-suggestions" role="listbox">
          {list.map((p, i) => (
            <li key={`${p.source}:${p.label}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={i === active ? 'active' : ''}
                onMouseDown={(e) => e.preventDefault()} // keep the focus in the field
                onClick={() => pick(p)}
              >
                <span className="place-label">{p.label}</span>
                <span className="muted small">{p.source === 'recent' ? t('place.used') : 'HSL'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** props for an event's place: the text, and coordinates only when picked. */
export function placeProps(value: PlaceValue): { location?: string; geo?: string } {
  const location = value.location.trim();
  if (!location) return {};
  return value.geo ? { location, geo: value.geo } : { location };
}
