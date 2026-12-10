// Philips Hue in the web app: a small cache of the bridge state shared by the
// Lights page and the command palette, the actions (applied to the cache at
// once, then confirmed by the bridge's answer), and the Settings panel.
import { useEffect, useSyncExternalStore } from 'react';
import type { HueGroup, HueLight, HueState, LightCommand } from '../../core/hue.ts';
import { api } from '../app/api.ts';
import { useI18n, type I18n, type MessageKey } from '../app/i18n.ts';
import { store, useStore } from '../app/store.ts';
import { toast } from '../app/toasts.ts';
import type { AppCommand } from './CommandPalette.tsx';
import { Icon } from './Icon.tsx';

export interface HueInfo {
  enabled: boolean;
  bridge?: string;
  problem?: string;
  state?: HueState;
  error?: string;
}

type T = I18n['t'];

let current: HueInfo | null = null;
let fetchedAt = 0;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function refreshHue(): Promise<void> {
  if (loading) return loading;
  loading = api<HueInfo>('GET', '/api/hue')
    .then(
      (info) => {
        current = info;
        fetchedAt = Date.now();
      },
      (err) => {
        current = { ...(current ?? { enabled: true }), error: (err as Error).message };
      },
    )
    .finally(() => {
      loading = null;
      emit();
    });
  return loading;
}

/** The bridge state; with `poll`, refreshed every 5 s while the window is visible. */
export function useHue(poll = false): HueInfo | null {
  const info = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    if (!poll) return;
    void refreshHue();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refreshHue();
    }, 5000);
    return () => clearInterval(timer);
  }, [poll]);
  return info;
}

/** What a command does to a light, for the instant (optimistic) update. */
function applyToLight(light: HueLight | undefined, cmd: LightCommand): void {
  if (!light) return;
  light.on = cmd.on ?? true;
  if (cmd.brightness !== undefined && light.brightness !== null) light.brightness = cmd.brightness;
  if (cmd.mirek !== undefined) {
    light.mirek = cmd.mirek;
    light.xy = null;
  }
  if (cmd.xy !== undefined) {
    light.xy = cmd.xy;
    light.mirek = null;
  }
}

/** Sends a command; resolves to the bridge's warnings, or null when it failed (already shown as a toast). */
async function send(t: T, method: 'PUT' | 'POST', path: string, body: unknown, optimistic?: (s: HueState) => void): Promise<string[] | null> {
  if (current?.state && optimistic) {
    const copy = structuredClone(current.state);
    optimistic(copy);
    current = { ...current, state: copy };
    emit();
  }
  try {
    const res = await api<{ warnings: string[]; state: HueState }>(method, path, body);
    current = { ...(current ?? { enabled: true }), state: res.state, error: undefined };
    fetchedAt = Date.now();
    emit();
    if (res.warnings.length) toast(t('hue.partial', { details: res.warnings.join(' · ') }), { kind: 'error' });
    return res.warnings;
  } catch (err) {
    toast((err as Error).message, { kind: 'error' });
    void refreshHue();
    return null;
  }
}

export const hue = {
  light: (t: T, light: HueLight, cmd: LightCommand) =>
    send(t, 'PUT', `/api/hue/lights/${light.id}`, cmd, (s) => applyToLight(s.lights.find((l) => l.id === light.id), cmd)),
  group: (t: T, group: HueGroup, cmd: LightCommand) => {
    if (!group.groupedLightId) return Promise.resolve(null);
    return send(t, 'PUT', `/api/hue/groups/${group.groupedLightId}`, cmd, (s) => {
      const g = [...s.rooms, ...s.zones].find((x) => x.id === group.id);
      if (!g) return;
      g.on = cmd.on ?? true;
      if (cmd.brightness !== undefined) g.brightness = cmd.brightness;
      for (const id of g.lightIds) applyToLight(s.lights.find((l) => l.id === id), cmd);
    });
  },
  scene: (t: T, sceneId: string) => send(t, 'POST', `/api/hue/scenes/${sceneId}`, {}),
  all: (t: T, on: boolean) =>
    send(t, 'POST', '/api/hue/all', { on }, (s) => {
      for (const l of s.lights) l.on = on;
      for (const g of [...s.rooms, ...s.zones]) g.on = on;
    }),
  /** A command the assistant prepared and the user confirmed in the chat. */
  confirmed: (t: T, endpoint: 'light' | 'group' | 'scene', id: string, command: LightCommand | null) =>
    endpoint === 'scene'
      ? send(t, 'POST', `/api/hue/scenes/${encodeURIComponent(id)}`, {})
      : send(t, 'PUT', `/api/hue/${endpoint === 'light' ? 'lights' : 'groups'}/${encodeURIComponent(id)}`, command ?? {}),
};

/** "Scene: Iltavalo (Koti)" → "Scene Iltavalo Koti", so typing without the punctuation also matches. */
const plain = (s: string) => s.replace(/[:()]/g, '').replace(/\s+/g, ' ').trim();

/** Palette commands: all lights, each room and zone, every scene. */
export function hueCommands({ t }: I18n, other: I18n): AppCommand[] {
  if (!store.hue.enabled) return [];
  if (!current || Date.now() - fetchedAt > 60_000) void refreshHue();
  const command = (id: string, key: MessageKey, params: Record<string, string>, run: () => Promise<unknown>): AppCommand => {
    const label = t(key, params);
    const otherLabel = other.t(key, params);
    return { id, label, keywords: [otherLabel, plain(label), plain(otherLabel), 'hue', 'lights', 'valot'], icon: 'bulb', run: () => void run() };
  };
  const commands = [command('hue-all-off', 'palette.lightsOff', {}, () => hue.all(t, false)), command('hue-all-on', 'palette.lightsOn', {}, () => hue.all(t, true))];
  for (const group of [...(current?.state?.rooms ?? []), ...(current?.state?.zones ?? [])]) {
    if (!group.groupedLightId) continue;
    const name = group.name;
    commands.push(
      command(`hue-on-${group.id}`, 'palette.groupOn', { name }, () => hue.group(t, group, { on: true })),
      command(`hue-off-${group.id}`, 'palette.groupOff', { name }, () => hue.group(t, group, { on: false })),
      ...group.scenes.map((scene) => command(`hue-scene-${scene.id}`, 'palette.scene', { scene: scene.name, group: name }, () => hue.scene(t, scene.id))),
    );
  }
  return commands;
}

/** Settings → Philips Hue: on or off, and how to set it up. */
export function HueSettings() {
  const s = useStore();
  const { t } = useI18n();
  const info = s.hue;
  return (
    <section className="panel hue-settings">
      <h3>
        <Icon name="bulb" size={14} /> {t('hue.title')}
      </h3>
      {info.enabled ? (
        <p>
          {t('hue.on', { bridge: info.bridge ?? '' })} <a href="#/lights">{t('hue.open')}</a>
        </p>
      ) : (
        <>
          <p>{t('hue.off')}</p>
          {info.problem && <p className="warn-text">{info.problem}</p>}
          <p className="muted">{t('hue.howTo')}</p>
        </>
      )}
      <p className="muted small">{t('hue.privacy')}</p>
    </section>
  );
}
