// A made-up Hue Bridge (CLIP v2 resources) for the Hue tests and the fake
// bridge used in browser checks. Shaped like a real bridge's answers.
import type { HueResources } from '../src/core/hue.ts';
import type { Requester } from '../src/server/hue.ts';

export const id = (n: number) => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;

export const IDS = {
  spot1: id(1),
  spot2: id(2),
  ceiling: id(3),
  couch: id(4),
  bedside: id(5),
  tree: id(6),
  office: id(20),
  living: id(21),
  bedroom: id(22),
  home: id(30),
  gOffice: id(40),
  gLiving: id(41),
  gBedroom: id(42),
  gHome: id(43),
  gAll: id(44),
  focus: id(50),
  relax: id(51),
  evening: id(52),
  bridgeHome: id(60),
};

const device = (n: number) => id(100 + n);

function light(
  lightId: string,
  deviceNo: number,
  name: string,
  archetype: string,
  options: { on: boolean; brightness?: number | null; mirek?: number | null; ct?: [number, number] | null; xy?: [number, number] | null },
) {
  return {
    id: lightId,
    id_v1: `/lights/${deviceNo}`,
    owner: { rid: device(deviceNo), rtype: 'device' },
    metadata: { name, archetype },
    on: { on: options.on },
    ...(options.brightness === null ? {} : { dimming: { brightness: options.brightness ?? 100, min_dim_level: 0.2 } }),
    ...(options.ct === null
      ? {}
      : {
          color_temperature: {
            mirek: options.mirek ?? null,
            mirek_valid: options.mirek != null,
            mirek_schema: { mirek_minimum: (options.ct ?? [153, 500])[0], mirek_maximum: (options.ct ?? [153, 500])[1] },
          },
        }),
    ...(options.xy === null ? {} : { color: { xy: { x: (options.xy ?? [0.4578, 0.41])[0], y: (options.xy ?? [0.4578, 0.41])[1] }, gamut_type: 'C' } }),
    mode: 'normal',
    type: 'light',
  };
}

const grouped = (groupedId: string, owner: string, rtype: string, on: boolean, brightness: number) => ({
  id: groupedId,
  owner: { rid: owner, rtype },
  on: { on },
  dimming: { brightness },
  type: 'grouped_light',
});

/** A fresh, mutable copy of the fictional bridge. */
export function hueFixture(): HueResources {
  return {
    light: [
      light(IDS.spot1, 1, 'Työpöydän spotti 1', 'single_spot', { on: true, brightness: 80, mirek: 366, ct: [153, 500], xy: [0.4578, 0.41] }),
      light(IDS.spot2, 2, 'Työpöydän spotti 2', 'single_spot', { on: true, brightness: 80, mirek: 366, ct: [153, 500], xy: [0.4578, 0.41] }),
      light(IDS.ceiling, 3, 'Kattovalo', 'classic_bulb', { on: false, brightness: 50, mirek: 454, ct: [153, 454], xy: null }),
      light(IDS.couch, 4, 'Sohvan lamppu', 'table_shade', { on: false, brightness: 60, mirek: null, ct: [153, 500], xy: [0.5831, 0.3897] }),
      light(IDS.bedside, 5, 'Yöpöydän valo', 'table_shade', { on: true, brightness: 20, mirek: null, ct: [153, 500], xy: [0.5831, 0.3897] }),
      light(IDS.tree, 6, 'Joulukuusen valot', 'plug', { on: true, brightness: null, ct: null, xy: null }),
    ],
    device: [
      ...[1, 2, 3, 4, 5, 6].map((n) => ({
        id: device(n),
        metadata: { name: `Device ${n}`, archetype: 'classic_bulb' },
        services: [
          { rid: id(200 + n), rtype: 'zigbee_connectivity' },
          { rid: [IDS.spot1, IDS.spot2, IDS.ceiling, IDS.couch, IDS.bedside, IDS.tree][n - 1], rtype: 'light' },
        ],
        type: 'device',
      })),
      { id: device(7), metadata: { name: 'Himmennin', archetype: 'unknown_archetype' }, services: [{ rid: id(207), rtype: 'zigbee_connectivity' }, { rid: id(300), rtype: 'button' }], type: 'device' },
    ],
    zigbee_connectivity: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: id(200 + n), owner: { rid: device(n), rtype: 'device' }, status: n === 5 ? 'connectivity_issue' : 'connected', type: 'zigbee_connectivity' })),
    room: [
      { id: IDS.office, metadata: { name: 'Työhuone', archetype: 'office' }, children: [1, 2].map((n) => ({ rid: device(n), rtype: 'device' })), services: [{ rid: IDS.gOffice, rtype: 'grouped_light' }], type: 'room' },
      { id: IDS.living, metadata: { name: 'Olohuone', archetype: 'living_room' }, children: [3, 4, 7].map((n) => ({ rid: device(n), rtype: 'device' })), services: [{ rid: IDS.gLiving, rtype: 'grouped_light' }], type: 'room' },
      { id: IDS.bedroom, metadata: { name: 'Makuuhuone', archetype: 'bedroom' }, children: [{ rid: device(5), rtype: 'device' }], services: [{ rid: IDS.gBedroom, rtype: 'grouped_light' }], type: 'room' },
    ],
    zone: [
      {
        id: IDS.home,
        metadata: { name: 'Koti', archetype: 'home' },
        children: [IDS.spot1, IDS.spot2, IDS.ceiling, IDS.couch, IDS.bedside].map((rid) => ({ rid, rtype: 'light' })),
        services: [{ rid: IDS.gHome, rtype: 'grouped_light' }],
        type: 'zone',
      },
    ],
    grouped_light: [
      grouped(IDS.gOffice, IDS.office, 'room', true, 80),
      grouped(IDS.gLiving, IDS.living, 'room', false, 55),
      grouped(IDS.gBedroom, IDS.bedroom, 'room', true, 20),
      grouped(IDS.gHome, IDS.home, 'zone', true, 60),
      grouped(IDS.gAll, IDS.bridgeHome, 'bridge_home', true, 60),
    ],
    scene: [
      { id: IDS.focus, metadata: { name: 'Keskittyminen' }, group: { rid: IDS.office, rtype: 'room' }, status: { active: 'static' }, type: 'scene' },
      { id: IDS.relax, metadata: { name: 'Rentoutuminen' }, group: { rid: IDS.living, rtype: 'room' }, status: { active: 'inactive' }, type: 'scene' },
      { id: IDS.evening, metadata: { name: 'Iltavalo' }, group: { rid: IDS.home, rtype: 'zone' }, status: { active: 'inactive' }, type: 'scene' },
    ],
    bridge_home: [{ id: IDS.bridgeHome, children: [], services: [{ rid: IDS.gAll, rtype: 'grouped_light' }], type: 'bridge_home' }],
  };
}

/** A bridge in memory: answers GETs from the fixture and applies PUTs to it. */
interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: any;
}

export function fakeBridge(key = 'test-key-not-real') {
  const resources = hueFixture() as Record<string, any[]>;
  const calls: Call[] = [];
  let override: ((call: Call) => { status: number; text: string } | Error | null) | null = null;
  const request: Requester = async (method, url, headers, body) => {
    const call = { method, path: new URL(url).pathname, headers, body: body === undefined ? undefined : JSON.parse(body) };
    calls.push(call);
    const forced = override?.(call);
    if (forced instanceof Error) throw forced;
    if (forced) return forced;
    if (headers['hue-application-key'] !== key) return { status: 403, text: JSON.stringify({ errors: [{ description: 'unauthorized user' }], data: [] }) };
    const m = /^\/clip\/v2\/resource\/(\w+)(?:\/([\w-]+))?$/.exec(call.path);
    if (!m) return { status: 404, text: '{}' };
    const [, type, id] = m;
    if (method === 'GET') return { status: 200, text: JSON.stringify({ errors: [], data: resources[type] ?? [] }) };
    const target = resources[type]?.find((r) => r.id === id);
    if (!target) return { status: 404, text: JSON.stringify({ errors: [{ description: 'Not Found' }], data: [] }) };
    const b = call.body ?? {};
    if (b.on) target.on = b.on;
    if (b.dimming) target.dimming = { ...target.dimming, ...b.dimming };
    if (b.color_temperature) target.color_temperature = { ...target.color_temperature, mirek: b.color_temperature.mirek, mirek_valid: true };
    if (b.color) {
      target.color = { ...target.color, xy: b.color.xy };
      if (target.color_temperature) target.color_temperature.mirek_valid = false;
    }
    if (b.recall) target.status = { active: 'static' };
    return { status: 200, text: JSON.stringify({ errors: [], data: [{ rid: id, rtype: type }] }) };
  };
  return {
    request,
    calls,
    resources,
    fail(fn: typeof override) {
      override = fn;
    },
  };
}
