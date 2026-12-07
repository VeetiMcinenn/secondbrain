// Philips Hue, the pure parts: reading the bridge's CLIP v2 resources into
// rooms, zones, lights and scenes, colour conversions, and checking a light
// command before it is sent. The server (src/server/hue.ts) talks to the
// bridge; the web app draws the controls.

export interface HueLight {
  id: string;
  name: string;
  archetype: string;
  on: boolean;
  /** 1–100; null when the light cannot dim. */
  brightness: number | null;
  /** Current colour temperature (mirek: 153 = cold … 500 = warm); null when not in that mode. */
  mirek: number | null;
  /** Supported colour temperatures; null when the light has none. */
  mirekRange: [number, number] | null;
  /** Current colour (CIE xy) when the light is in colour mode. */
  xy: { x: number; y: number } | null;
  /** Can show colours (not only white tones). */
  color: boolean;
  /** False when the bridge has lost touch with the light (e.g. switched off at the wall). */
  reachable: boolean;
}

export interface HueScene {
  id: string;
  name: string;
  active: boolean;
}

export interface HueGroup {
  /** The room or zone. */
  id: string;
  kind: 'room' | 'zone';
  name: string;
  archetype: string;
  /** The grouped_light that switches the whole room or zone. */
  groupedLightId: string | null;
  lightIds: string[];
  on: boolean;
  brightness: number | null;
  scenes: HueScene[];
}

export interface HueState {
  lights: HueLight[];
  rooms: HueGroup[];
  zones: HueGroup[];
  /** Lights that are in no room. */
  unassigned: string[];
  /** The grouped_light of the whole home (all lights). */
  allId: string | null;
}

/** The CLIP v2 resource types the state is built from. */
export const HUE_RESOURCES = ['light', 'room', 'zone', 'grouped_light', 'scene', 'device', 'zigbee_connectivity', 'bridge_home'] as const;
export type HueResources = Record<(typeof HUE_RESOURCES)[number], unknown[]>;

type Raw = Record<string, any>;
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'fi');

/** Rooms, zones, lights and scenes from the bridge's resource lists. */
export function normalizeHue(raw: HueResources): HueState {
  const list = (key: keyof HueResources): Raw[] => (Array.isArray(raw[key]) ? (raw[key] as Raw[]).filter((r) => r && typeof r.id === 'string') : []);
  const connectivity = new Map(list('zigbee_connectivity').map((z) => [str(z.owner?.rid), str(z.status)]));

  const lights: HueLight[] = list('light')
    .map((l) => {
      const ct = l.color_temperature;
      const schema = ct?.mirek_schema;
      const status = connectivity.get(str(l.owner?.rid));
      return {
        id: l.id,
        name: str(l.metadata?.name, 'Light'),
        archetype: str(l.metadata?.archetype, 'classic_bulb'),
        on: l.on?.on === true,
        brightness: l.dimming ? Math.max(0, Math.min(100, numOrNull(l.dimming.brightness) ?? 0)) : null,
        mirek: ct && ct.mirek_valid !== false ? numOrNull(ct.mirek) : null,
        mirekRange: ct ? [numOrNull(schema?.mirek_minimum) ?? 153, numOrNull(schema?.mirek_maximum) ?? 500] : null,
        xy: l.color?.xy && !(ct && ct.mirek_valid === true) ? { x: Number(l.color.xy.x), y: Number(l.color.xy.y) } : null,
        color: !!l.color,
        reachable: status === undefined || status === 'connected',
      } satisfies HueLight;
    })
    .sort(byName);
  const lightIds = new Set(lights.map((l) => l.id));

  // Rooms contain devices; a device offers its light(s) as services.
  const lightsOfDevice = new Map(
    list('device').map((d) => [d.id as string, (Array.isArray(d.services) ? d.services : []).filter((s: Raw) => s?.rtype === 'light').map((s: Raw) => str(s.rid))]),
  );
  const grouped = new Map(list('grouped_light').map((g) => [g.id as string, g]));
  const scenesOf = new Map<string, HueScene[]>();
  for (const s of list('scene')) {
    const group = str(s.group?.rid);
    const scenes = scenesOf.get(group) ?? [];
    scenes.push({ id: s.id, name: str(s.metadata?.name, 'Scene'), active: !!s.status?.active && s.status.active !== 'inactive' });
    scenesOf.set(group, scenes);
  }
  const order = new Map(lights.map((l, i) => [l.id, i]));

  const group = (g: Raw, kind: 'room' | 'zone'): HueGroup => {
    const children: Raw[] = Array.isArray(g.children) ? g.children : [];
    const ids = children.flatMap((c) => (c?.rtype === 'device' ? (lightsOfDevice.get(str(c.rid)) ?? []) : c?.rtype === 'light' ? [str(c.rid)] : []));
    const groupedLightId = (Array.isArray(g.services) ? g.services : []).find((s: Raw) => s?.rtype === 'grouped_light')?.rid ?? null;
    const gl = groupedLightId ? grouped.get(groupedLightId) : undefined;
    const members = [...new Set(ids)].filter((id) => lightIds.has(id)).sort((a, b) => order.get(a)! - order.get(b)!);
    return {
      id: g.id,
      kind,
      name: str(g.metadata?.name, kind === 'room' ? 'Room' : 'Zone'),
      archetype: str(g.metadata?.archetype, 'other'),
      groupedLightId,
      lightIds: members,
      on: gl ? gl.on?.on === true : members.some((id) => lights.find((l) => l.id === id)?.on),
      brightness: gl?.dimming ? numOrNull(gl.dimming.brightness) : null,
      scenes: (scenesOf.get(g.id) ?? []).sort(byName),
    };
  };
  const rooms = list('room').map((r) => group(r, 'room')).sort(byName);
  const zones = list('zone').map((z) => group(z, 'zone')).sort(byName);
  const inRoom = new Set(rooms.flatMap((r) => r.lightIds));
  const home = list('bridge_home')[0];
  const allId = (Array.isArray(home?.services) ? home.services : []).find((s: Raw) => s?.rtype === 'grouped_light')?.rid ?? null;
  return { lights, rooms, zones, unassigned: lights.filter((l) => !inRoom.has(l.id)).map((l) => l.id), allId };
}

// ── Commands ────────────────────────────────────────────────────────────

export interface LightCommand {
  on?: boolean;
  /** 1–100 */
  brightness?: number;
  /** 153–500 */
  mirek?: number;
  xy?: { x: number; y: number };
}

export class HueCommandError extends Error {}

/**
 * The CLIP v2 body for a light or grouped_light command. Setting brightness,
 * a colour temperature or a colour also switches the light on (unless the
 * command says otherwise), as moving a slider is meant to.
 */
export function commandBody(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HueCommandError('expected a light command');
  const cmd = input as Record<string, unknown>;
  const body: Record<string, unknown> = {};
  if (cmd.brightness !== undefined) {
    const b = Number(cmd.brightness);
    if (!Number.isFinite(b) || b < 1 || b > 100) throw new HueCommandError('brightness must be 1–100');
    body.dimming = { brightness: Math.round(b * 10) / 10 };
  }
  if (cmd.mirek !== undefined) {
    const m = Number(cmd.mirek);
    if (!Number.isFinite(m)) throw new HueCommandError('mirek must be a number');
    body.color_temperature = { mirek: Math.round(Math.min(500, Math.max(153, m))) };
  }
  if (cmd.xy !== undefined) {
    const xy = cmd.xy as { x?: unknown; y?: unknown } | null;
    const x = Number(xy?.x);
    const y = Number(xy?.y);
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new HueCommandError('xy must be two numbers between 0 and 1');
    body.color = { xy: { x: Math.round(x * 10_000) / 10_000, y: Math.round(y * 10_000) / 10_000 } };
  }
  if (cmd.on !== undefined) {
    if (typeof cmd.on !== 'boolean') throw new HueCommandError('on must be true or false');
    body.on = { on: cmd.on };
  } else if (Object.keys(body).length > 0) {
    body.on = { on: true };
  }
  if (Object.keys(body).length === 0) throw new HueCommandError('nothing to change');
  return body;
}

/** A bridge id (UUID); anything else never reaches a URL. */
export function isHueId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

// ── Colour ──────────────────────────────────────────────────────────────

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const toLinear = (v: number) => (v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92);
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** "#ff8800" → CIE xy, with the wide-gamut conversion Philips documents. */
export function hexToXy(hex: string): { x: number; y: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new HueCommandError(`not a colour: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => toLinear(parseInt(m[1].slice(i, i + 2), 16) / 255));
  const X = r * 0.664511 + g * 0.154324 + b * 0.162028;
  const Y = r * 0.283881 + g * 0.668433 + b * 0.047685;
  const Z = r * 0.000088 + g * 0.07231 + b * 0.986039;
  const sum = X + Y + Z;
  if (sum === 0) return { x: 0.3127, y: 0.329 };
  return { x: Math.round((X / sum) * 10_000) / 10_000, y: Math.round((Y / sum) * 10_000) / 10_000 };
}

/** CIE xy → "#rrggbb" at full brightness (for showing a light's colour). */
export function xyToHex(xy: { x: number; y: number }): string {
  const y = Math.max(xy.y, 0.0001);
  const Y = 1;
  const X = (Y / y) * xy.x;
  const Z = (Y / y) * (1 - xy.x - xy.y);
  let r = X * 1.656492 - Y * 0.354851 - Z * 0.255038;
  let g = -X * 0.707196 + Y * 1.655397 + Z * 0.036152;
  let b = X * 0.051713 - Y * 0.121364 + Z * 1.01153;
  const max = Math.max(r, g, b, 1);
  [r, g, b] = [r, g, b].map((v) => clamp01(toGamma(clamp01(v / max))));
  return `#${[r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** A colour temperature (mirek) as an approximate display colour. */
export function mirekToHex(mirek: number): string {
  const t = 1_000_000 / mirek / 100; // kelvin / 100
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return `#${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
}

/** What a light looks like right now (for its swatch). */
export function lightHex(light: HueLight): string {
  if (light.xy) return xyToHex(light.xy);
  return mirekToHex(light.mirek ?? 366);
}
