import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { commandBody, hexToXy, isHueId, lightHex, mirekToHex, normalizeHue, xyToHex } from '../../src/core/hue.ts';
import { hueFixture, IDS } from '../hue-fixture.ts';

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

describe('Hue: reading the bridge', () => {
  it('builds rooms from devices, zones from lights, and scenes per group', () => {
    const s = normalizeHue(hueFixture());
    assert.deepEqual(
      s.rooms.map((r) => [r.name, r.lightIds.length, r.on, r.brightness, r.scenes.map((x) => `${x.name}${x.active ? '*' : ''}`)]),
      [
        ['Makuuhuone', 1, true, 20, []],
        ['Olohuone', 2, false, 55, ['Rentoutuminen']],
        ['Työhuone', 2, true, 80, ['Keskittyminen*']],
      ],
      'sorted by name; the dimmer switch is not a light',
    );
    assert.deepEqual(s.zones.map((z) => [z.name, z.kind, z.lightIds.length, z.groupedLightId, z.scenes.map((x) => x.name)]), [['Koti', 'zone', 5, IDS.gHome, ['Iltavalo']]]);
    assert.equal(s.allId, IDS.gAll);
    assert.deepEqual(s.unassigned, [IDS.tree]);
    assert.deepEqual(
      s.rooms.find((r) => r.name === 'Olohuone')!.lightIds,
      [IDS.ceiling, IDS.couch],
      'lights in a room are in name order',
    );
  });

  it('describes each light: dimming, white tones, colour, reachability', () => {
    const lights = new Map(normalizeHue(hueFixture()).lights.map((l) => [l.id, l]));
    const spot = lights.get(IDS.spot1)!;
    assert.deepEqual([spot.on, spot.brightness, spot.mirek, spot.mirekRange, spot.xy, spot.color, spot.reachable], [true, 80, 366, [153, 500], null, true, true]);
    const ceiling = lights.get(IDS.ceiling)!;
    assert.deepEqual([ceiling.mirek, ceiling.mirekRange, ceiling.color, ceiling.xy], [454, [153, 454], false, null]);
    const couch = lights.get(IDS.couch)!;
    assert.deepEqual([couch.mirek, couch.xy], [null, { x: 0.5831, y: 0.3897 }], 'in colour mode');
    assert.equal(lights.get(IDS.bedside)!.reachable, false);
    const tree = lights.get(IDS.tree)!;
    assert.deepEqual([tree.brightness, tree.mirekRange, tree.color], [null, null, false], 'a plug only switches');
  });

  it('tolerates missing or odd resources', () => {
    const empty = normalizeHue({ light: [], room: [], zone: [], grouped_light: [], scene: [], device: [], zigbee_connectivity: [], bridge_home: [] });
    assert.deepEqual(empty, { lights: [], rooms: [], zones: [], unassigned: [], allId: null });
    const odd = hueFixture();
    (odd.light as unknown[]).push(null, { name: 'no id' });
    assert.equal(normalizeHue(odd).lights.length, 6);
  });
});

describe('Hue: commands', () => {
  it('turns a command into the bridge body; dimming or colour also switches on', () => {
    assert.deepEqual(commandBody({ on: false }), { on: { on: false } });
    assert.deepEqual(commandBody({ brightness: 42.26 }), { dimming: { brightness: 42.3 }, on: { on: true } });
    assert.deepEqual(commandBody({ mirek: 600 }), { color_temperature: { mirek: 500 }, on: { on: true } });
    assert.deepEqual(commandBody({ xy: { x: 0.70061, y: 0.2993 }, on: true }), { color: { xy: { x: 0.7006, y: 0.2993 } }, on: { on: true } });
    for (const bad of [null, [], {}, { brightness: 0 }, { brightness: 101 }, { on: 'yes' }, { xy: { x: 2, y: 0 } }, { mirek: 'warm' }]) {
      assert.throws(() => commandBody(bad), Error, JSON.stringify(bad));
    }
  });

  it('only accepts bridge ids', () => {
    assert.equal(isHueId(IDS.spot1), true);
    for (const bad of ['../../api', 'abc', `${IDS.spot1}/x`]) assert.equal(isHueId(bad), false);
  });
});

describe('Hue: colour', () => {
  it('converts colours to CIE xy and back', () => {
    assert.deepEqual(hexToXy('#ff0000'), { x: 0.7006, y: 0.2993 });
    assert.deepEqual(hexToXy('#FFFFFF'), { x: 0.3227, y: 0.329 });
    assert.deepEqual(hexToXy('#000000'), { x: 0.3127, y: 0.329 });
    assert.throws(() => hexToXy('orange'));
    for (const hex of ['#ff0000', '#ff8800', '#3366ff', '#00ffcc']) {
      const back = channels(xyToHex(hexToXy(hex)));
      channels(hex).forEach((v, i) => assert.ok(Math.abs(v - back[i]) <= 6, `${hex} → ${xyToHex(hexToXy(hex))}`));
    }
  });

  it('shows colour temperatures and a light’s current colour', () => {
    assert.equal(mirekToHex(500), '#ff890e');
    assert.equal(mirekToHex(153), '#fffffb');
    const lights = normalizeHue(hueFixture()).lights;
    assert.equal(lightHex(lights.find((l) => l.id === IDS.ceiling)!), mirekToHex(454));
    assert.equal(lightHex(lights.find((l) => l.id === IDS.couch)!), xyToHex({ x: 0.5831, y: 0.3897 }));
  });
});
