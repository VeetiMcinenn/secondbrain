// Lights (G L): every Philips Hue room and zone with an on/off switch, a
// brightness slider and its scenes, and each light with its own switch,
// brightness, white tone and colour. Changes show at once and are confirmed
// by the bridge; the page re-reads the bridge every few seconds while open.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { hexToXy, lightHex, mirekToHex, xyToHex, type HueGroup, type HueLight } from '../../core/hue.ts';
import { useI18n, type MessageKey } from '../app/i18n.ts';
import { useStore } from '../app/store.ts';
import { hue, HueSettings, useHue } from '../components/hue.tsx';

const SWATCHES: [name: string, hex: string][] = [
  ['red', '#ff2a1a'],
  ['orange', '#ff8a00'],
  ['yellow', '#ffd23f'],
  ['green', '#2ecc40'],
  ['teal', '#1fd1c1'],
  ['blue', '#2f6bff'],
  ['violet', '#8b5cf6'],
  ['pink', '#ff4fa3'],
];

/** Calls `fn` once the value has stopped changing for a moment (sliders, colour pickers). */
function useDebounced<A extends unknown[]>(fn: (...args: A) => void, ms = 300): (...args: A) => void {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => () => clearTimeout(timer.current), []);
  return (...args: A) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => latest.current(...args), ms);
  };
}

/** A slider that shows its own value while dragged and commits when it settles. */
function Slider({ value, min, max, label, className, style, onCommit }: { value: number; min: number; max: number; label: string; className: string; style?: CSSProperties; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const commit = useDebounced((v: number) => {
    onCommit(v);
    setDraft(null);
  });
  return (
    <input
      type="range"
      className={className}
      min={min}
      max={max}
      value={draft ?? value}
      aria-label={label}
      title={label}
      style={style}
      onChange={(e) => {
        const v = Number(e.target.value);
        setDraft(v);
        commit(v);
      }}
    />
  );
}

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} title={label} className={`switch${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

export function LightsView() {
  const s = useStore();
  const { t } = useI18n();
  const info = useHue(true);
  if (!s.hue.enabled) {
    return (
      <div className="view narrow lights-view">
        <header className="view-header">
          <h1>{t('nav.lights')}</h1>
        </header>
        <HueSettings />
      </div>
    );
  }
  const state = info?.state;
  const byId = new Map((state?.lights ?? []).map((l) => [l.id, l]));
  const lightsOf = (ids: string[]) => ids.map((id) => byId.get(id)).filter((l): l is HueLight => !!l);
  const on = state?.lights.filter((l) => l.on).length ?? 0;

  return (
    <div className="view lights-view">
      <header className="view-header">
        <h1>{t('nav.lights')}</h1>
        {state && <span className="subtitle">{t('hue.lightsOn', { n: on, total: state.lights.length })}</span>}
        <span className="spacer" />
        {state && state.lights.length > 0 && (
          <span className="lights-all">
            <button className="button ghost small" onClick={() => void hue.all(t, true)}>
              {t('hue.allOn')}
            </button>
            <button className="button ghost small" onClick={() => void hue.all(t, false)}>
              {t('hue.allOff')}
            </button>
          </span>
        )}
      </header>
      {info?.error && <p className="warn-text">{info.error}</p>}
      {!state && !info?.error && <p className="muted">{t('hue.loading')}</p>}
      {state && state.lights.length === 0 && <p className="muted">{t('hue.empty')}</p>}
      {state?.rooms.map((room) => <GroupCard key={room.id} group={room} lights={lightsOf(room.lightIds)} />)}
      {state && state.unassigned.length > 0 && (
        <section className="light-group">
          <div className="light-group-head">
            <h2>{t('hue.other')}</h2>
          </div>
          <ul className="light-rows">
            {lightsOf(state.unassigned).map((light) => (
              <LightRow key={light.id} light={light} />
            ))}
          </ul>
        </section>
      )}
      {state && state.zones.length > 0 && (
        <>
          <h2 className="lights-subhead">{t('hue.zones')}</h2>
          {state.zones.map((zone) => (
            <GroupCard key={zone.id} group={zone} lights={lightsOf(zone.lightIds)} compact />
          ))}
        </>
      )}
    </div>
  );
}

function GroupCard({ group, lights, compact = false }: { group: HueGroup; lights: HueLight[]; compact?: boolean }) {
  const { t } = useI18n();
  const on = lights.filter((l) => l.on).length;
  const dimmable = lights.some((l) => l.brightness !== null);
  return (
    <section className={`light-group${group.on ? ' on' : ''}${compact ? ' compact' : ''}`}>
      <div className="light-group-head">
        <h2>{group.name}</h2>
        <span className="muted small">{t('hue.lightsOn', { n: on, total: lights.length })}</span>
        <span className="spacer" />
        {dimmable && group.groupedLightId && (
          <Slider
            className="brightness-slider"
            min={1}
            max={100}
            value={Math.max(1, Math.round(group.brightness ?? 1))}
            label={t('hue.brightnessOf', { name: group.name })}
            onCommit={(brightness) => void hue.group(t, group, { brightness })}
          />
        )}
        {group.groupedLightId && <Switch on={group.on} label={t('hue.switch', { name: group.name })} onChange={(value) => void hue.group(t, group, { on: value })} />}
      </div>
      {group.scenes.length > 0 && (
        <div className="scene-chips" role="group" aria-label={t('hue.scenes')}>
          {group.scenes.map((scene) => (
            <button key={scene.id} type="button" className={`scene-chip${scene.active ? ' active' : ''}`} onClick={() => void hue.scene(t, scene.id)}>
              {scene.name}
            </button>
          ))}
        </div>
      )}
      {compact ? (
        <p className="muted small zone-lights">{lights.map((l) => l.name).join(', ')}</p>
      ) : (
        <ul className="light-rows">
          {lights.map((light) => (
            <LightRow key={light.id} light={light} />
          ))}
        </ul>
      )}
    </section>
  );
}

function LightRow({ light }: { light: HueLight }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const colourable = light.color || !!light.mirekRange;
  const dot = { '--c': lightHex(light) } as CSSProperties;
  return (
    <li className={`light-row${light.on ? ' on' : ''}${light.reachable ? '' : ' unreachable'}`}>
      <div className="light-line">
        {colourable ? (
          <button type="button" className="light-dot" style={dot} aria-expanded={open} aria-label={t('hue.colourOf', { name: light.name })} title={t('hue.colourOf', { name: light.name })} onClick={() => setOpen(!open)} />
        ) : (
          <span className="light-dot" style={dot} aria-hidden="true" />
        )}
        <span className="light-name">
          {light.name}
          {!light.reachable && <span className="warn-text small"> · {t('hue.unreachable')}</span>}
        </span>
        <span className="spacer" />
        {light.brightness !== null && (
          <Slider
            className="brightness-slider"
            min={1}
            max={100}
            value={Math.max(1, Math.round(light.brightness))}
            label={t('hue.brightnessOf', { name: light.name })}
            onCommit={(brightness) => void hue.light(t, light, { brightness })}
          />
        )}
        <Switch on={light.on} label={t('hue.switch', { name: light.name })} onChange={(value) => void hue.light(t, light, { on: value })} />
      </div>
      {open && colourable && <ColourControls light={light} />}
    </li>
  );
}

function ColourControls({ light }: { light: HueLight }) {
  const { t } = useI18n();
  const [min, max] = light.mirekRange ?? [153, 500];
  const custom = useDebounced((hex: string) => void hue.light(t, light, { xy: hexToXy(hex) }));
  return (
    <div className="light-colour">
      {light.mirekRange && (
        <Slider
          className="warmth-slider"
          min={min}
          max={max}
          // Warm on the left, cool on the right (high mirek = warm).
          value={min + max - (light.mirek ?? Math.round((min + max) / 2))}
          label={t('hue.warmth')}
          style={{ background: `linear-gradient(to right, ${mirekToHex(max)}, ${mirekToHex(min)})` }}
          onCommit={(v) => void hue.light(t, light, { mirek: min + max - v })}
        />
      )}
      {light.color && (
        <div className="swatches">
          {SWATCHES.map(([name, hex]) => (
            <button
              key={name}
              type="button"
              className="swatch"
              style={{ '--c': hex } as CSSProperties}
              aria-label={t(`color.${name}` as MessageKey)}
              title={t(`color.${name}` as MessageKey)}
              onClick={() => void hue.light(t, light, { xy: hexToXy(hex) })}
            />
          ))}
          <input type="color" className="custom-colour" defaultValue={light.xy ? xyToHex(light.xy) : '#ffffff'} aria-label={t('hue.customColour')} title={t('hue.customColour')} onChange={(e) => custom(e.target.value)} />
        </div>
      )}
    </div>
  );
}
