import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { HueCommandError } from '../../src/core/hue.ts';
import { createApp } from '../../src/server/app.ts';
import { bridgeBase, deviceTypeFor, discoverBridges, HueError, hueConfigFromEnv, HueService, pairBridge, readOpenHueConfig, setEnvValues, type Requester } from '../../src/server/hue.ts';
import { openTestStore, type TestStore } from '../helpers.ts';
import { hueFixture, IDS } from '../hue-fixture.ts';

const KEY = 'test-key-not-real';
const CONFIG = { base: 'https://192.168.0.83', key: KEY };

interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: any;
}

/** A bridge in memory: answers GETs from the fixture and applies PUTs to it. */
function fakeBridge() {
  const resources = hueFixture() as Record<string, any[]>;
  const calls: Call[] = [];
  let override: ((call: Call) => { status: number; text: string } | Error | null) | null = null;
  const request: Requester = async (method, url, headers, body) => {
    const call = { method, path: new URL(url).pathname, headers, body: body === undefined ? undefined : JSON.parse(body) };
    calls.push(call);
    const forced = override?.(call);
    if (forced instanceof Error) throw forced;
    if (forced) return forced;
    if (headers['hue-application-key'] !== KEY) return { status: 403, text: JSON.stringify({ errors: [{ description: 'unauthorized user' }], data: [] }) };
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

describe('Philips Hue service', () => {
  let clock: number;
  let bridge: ReturnType<typeof fakeBridge>;
  const service = () => new HueService(CONFIG, { request: bridge.request, now: () => clock });

  beforeEach(() => {
    clock = 1_000_000;
    bridge = fakeBridge();
  });

  it('is configured from .env, and off without it', () => {
    assert.deepEqual(hueConfigFromEnv({}), { config: null, problem: null });
    assert.match(hueConfigFromEnv({ SECONDBRAIN_HUE_BRIDGE: '192.168.0.83' }).problem!, /SECONDBRAIN_HUE_KEY is not set/);
    assert.match(hueConfigFromEnv({ SECONDBRAIN_HUE_KEY: KEY }).problem!, /SECONDBRAIN_HUE_BRIDGE is not set/);
    assert.deepEqual(hueConfigFromEnv({ SECONDBRAIN_HUE_BRIDGE: ' 192.168.0.83 ', SECONDBRAIN_HUE_KEY: KEY }).config, CONFIG);
    assert.equal(bridgeBase('http://127.0.0.1:4397/'), 'http://127.0.0.1:4397');
    assert.equal(bridgeBase('https://user:pw@hue.local'), null);
    assert.deepEqual(service().info(), { enabled: true, bridge: '192.168.0.83' });
    assert.deepEqual(new HueService(null, { problem: 'x' }).info(), { enabled: false, problem: 'x' });
  });

  it('reads the state with the key, caches it briefly and re-reads the room layout once a minute', async () => {
    const hue = service();
    const state = await hue.state();
    assert.equal(state.rooms.length, 3);
    assert.equal(bridge.calls.length, 8);
    assert.ok(bridge.calls.every((c) => c.method === 'GET' && c.headers['hue-application-key'] === KEY));
    await hue.state();
    assert.equal(bridge.calls.length, 8, 'cached');
    clock += 2000;
    await hue.state();
    assert.deepEqual(
      bridge.calls.slice(8).map((c) => c.path.split('/').pop()),
      ['light', 'grouped_light', 'scene', 'zigbee_connectivity'],
    );
    clock += 60_000;
    await hue.state();
    assert.equal(bridge.calls.length, 8 + 4 + 8);
    const fresh = service();
    await Promise.all([fresh.state(), fresh.state()]);
    assert.equal(bridge.calls.length, 8 + 4 + 8 + 8, 'simultaneous callers share one read');
  });

  it('switches and dims lights, rooms, scenes and the whole home', async () => {
    const hue = service();
    const dimmed = await hue.setLight(IDS.ceiling, { brightness: 40 });
    const put = bridge.calls.find((c) => c.method === 'PUT')!;
    assert.deepEqual([put.path, put.body, put.headers['hue-application-key']], [`/clip/v2/resource/light/${IDS.ceiling}`, { dimming: { brightness: 40 }, on: { on: true } }, KEY]);
    assert.deepEqual(dimmed.warnings, []);
    const ceiling = dimmed.state.lights.find((l) => l.id === IDS.ceiling)!;
    assert.deepEqual([ceiling.on, ceiling.brightness], [true, 40], 'the answer carries the new state');

    await hue.setGroup(IDS.gLiving, { on: false });
    await hue.recallScene(IDS.relax);
    await hue.setAll(false);
    assert.deepEqual(
      bridge.calls.filter((c) => c.method === 'PUT').map((c) => [c.path.replace('/clip/v2/resource/', ''), c.body]),
      [
        [`light/${IDS.ceiling}`, { dimming: { brightness: 40 }, on: { on: true } }],
        [`grouped_light/${IDS.gLiving}`, { on: { on: false } }],
        [`scene/${IDS.relax}`, { recall: { action: 'active' } }],
        [`grouped_light/${IDS.gAll}`, { on: { on: false } }],
      ],
    );
    await assert.rejects(hue.setLight('../../config', { on: true }), (err: HueError) => err.status === 400);
    await assert.rejects(hue.setLight(IDS.ceiling, { brightness: 0 }), HueCommandError);
  });

  it('reports lights that did not confirm (207) as warnings', async () => {
    bridge.fail((call) =>
      call.method === 'PUT'
        ? { status: 207, text: JSON.stringify({ data: [{ rid: IDS.bedside, rtype: 'light' }], errors: [{ description: 'device (Yöpöydän valo) has communication issues, command (.on.on) may not have effect' }] }) }
        : null,
    );
    const result = await service().setLight(IDS.bedside, { on: false });
    assert.deepEqual(result.warnings, ['device (Yöpöydän valo) has communication issues, command (.on.on) may not have effect']);
  });

  it('explains failures without revealing the key', async () => {
    const failWith = async (fn: Parameters<typeof bridge.fail>[0]) => {
      bridge.fail(fn);
      return (await service().state().catch((err: Error) => err)) as HueError;
    };
    const messages = [
      (await failWith(() => ({ status: 403, text: '{"errors":[{"description":"unauthorized user"}],"data":[]}' }))).message,
      (await failWith(() => new TypeError('connect EHOSTUNREACH'))).message,
      (await failWith(() => Object.assign(new Error('timeout'), { name: 'TimeoutError' }))).message,
      (await failWith(() => ({ status: 500, text: '{"errors":[{"description":"internal error"}],"data":[]}' }))).message,
      (await failWith(() => ({ status: 200, text: '<html>' }))).message,
    ];
    assert.deepEqual(messages, [
      'The Hue Bridge did not accept the key. Pair again with npm run hue:pair.',
      'Could not reach the Hue Bridge at 192.168.0.83. Is it on, and on the same network?',
      'The Hue Bridge at 192.168.0.83 did not answer in 8 seconds.',
      'The Hue Bridge answered 500: internal error',
      'The Hue Bridge sent an unexpected answer.',
    ]);
    assert.ok(messages.every((m) => !m.includes(KEY)));
    await assert.rejects(new HueService(null).state(), /not set up/);
  });
});

describe('Philips Hue over the API', () => {
  let t: TestStore;
  let bridge: ReturnType<typeof fakeBridge>;
  beforeEach(() => {
    t = openTestStore();
    bridge = fakeBridge();
  });
  afterEach(() => t.cleanup());
  const call = (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) =>
    app.request(`http://127.0.0.1:4310${path}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  it('is off without a bridge', async () => {
    const app = createApp({ store: t.store, port: 4310 });
    assert.deepEqual(await (await call(app, 'GET', '/api/hue')).json(), { enabled: false });
    assert.equal((await call(app, 'POST', '/api/hue/all', { on: false })).status, 503);
  });

  it('shows the lights and changes them', async () => {
    let clock = 0;
    const app = createApp({ store: t.store, port: 4310, hue: new HueService(CONFIG, { request: bridge.request, now: () => clock }) });
    const boot = await (await call(app, 'GET', '/api/bootstrap')).text();
    assert.deepEqual(JSON.parse(boot).hue, { enabled: true, bridge: '192.168.0.83' });
    assert.ok(!boot.includes(KEY), 'the key never reaches the browser');

    const info = (await (await call(app, 'GET', '/api/hue')).json()) as { enabled: boolean; state: { rooms: unknown[]; lights: unknown[] } };
    assert.deepEqual([info.enabled, info.state.rooms.length, info.state.lights.length], [true, 3, 6]);

    const off = await call(app, 'PUT', `/api/hue/lights/${IDS.spot1}`, { on: false });
    assert.equal(off.status, 200);
    const offBody = (await off.json()) as { warnings: string[]; state: { lights: { id: string; on: boolean }[] } };
    assert.equal(offBody.state.lights.find((l) => l.id === IDS.spot1)!.on, false);
    assert.equal((await call(app, 'PUT', `/api/hue/lights/${IDS.spot1}`, { brightness: 0 })).status, 400);
    assert.equal((await call(app, 'PUT', '/api/hue/lights/not-an-id', { on: true })).status, 400);
    assert.equal((await call(app, 'PUT', `/api/hue/groups/${IDS.gOffice}`, { mirek: 300 })).status, 200);
    assert.equal((await call(app, 'POST', `/api/hue/scenes/${IDS.focus}`, {})).status, 200);
    assert.equal((await call(app, 'POST', '/api/hue/all', { on: 'x' })).status, 400);
    assert.equal((await call(app, 'POST', '/api/hue/all', { on: false })).status, 200);
    assert.equal((await call(app, 'PUT', `/api/hue/lights/${'1'.repeat(8)}-2222-4333-8444-999999999999`, { on: true })).status, 404);

    bridge.fail(() => new TypeError('fetch failed'));
    clock += 5000; // past the short state cache
    const down = (await (await call(app, 'GET', '/api/hue')).json()) as { enabled: boolean; error: string };
    assert.deepEqual([down.enabled, down.error], [true, 'Could not reach the Hue Bridge at 192.168.0.83. Is it on, and on the same network?']);
  });
});

describe('pairing with the bridge', () => {
  it('waits for the link button and returns the new key', async () => {
    const answers = [
      [{ error: { type: 101, address: '', description: 'link button not pressed' } }],
      [{ error: { type: 101, address: '', description: 'link button not pressed' } }],
      [{ success: { username: KEY, clientkey: 'ABC' } }],
    ];
    const bodies: unknown[] = [];
    const request: Requester = async (_method, url, _headers, body) => {
      assert.equal(url, 'https://192.168.0.83/api');
      bodies.push(JSON.parse(body!));
      return { status: 200, text: JSON.stringify(answers.shift()) };
    };
    const waiting: number[] = [];
    const key = await pairBridge(request, 'https://192.168.0.83', { deviceType: 'secondbrain#test', wait: async () => {}, onWaiting: (left) => waiting.push(left) });
    assert.equal(key, KEY);
    assert.deepEqual(bodies[0], { devicetype: 'secondbrain#test', generateclientkey: true });
    assert.deepEqual(waiting, [29, 28]);
  });

  it('gives up with a clear message', async () => {
    const notPressed: Requester = async () => ({ status: 200, text: '[{"error":{"type":101,"description":"link button not pressed"}}]' });
    await assert.rejects(pairBridge(notPressed, 'https://192.168.0.83', { deviceType: 'x', tries: 3, wait: async () => {} }), /not pressed in time/);
    const refused: Requester = async () => ({ status: 200, text: '[{"error":{"type":7,"description":"invalid value for parameter, devicetype"}}]' });
    await assert.rejects(pairBridge(refused, 'https://192.168.0.83', { deviceType: 'x', wait: async () => {} }), /refused: invalid value/);
    const offline: Requester = async () => {
      throw new TypeError('fetch failed');
    };
    await assert.rejects(pairBridge(offline, 'https://192.168.0.83', { deviceType: 'x', wait: async () => {} }), /Could not reach the Hue Bridge at 192\.168\.0\.83/);
  });

  it('names the app, finds bridges and writes .env', async () => {
    assert.equal(deviceTypeFor('DESKTOP-ABC123'), 'secondbrain#DESKTOP-ABC123');
    assert.equal(deviceTypeFor('Veeti’s läppäri.local'), 'secondbrain#Veetis lpprilocal');
    assert.equal(deviceTypeFor('A'.repeat(30)), `secondbrain#${'A'.repeat(19)}`);
    assert.equal(deviceTypeFor('ÄÖ'), 'secondbrain#computer');
    const fetcher = (async () => Response.json([{ id: 'x', internalipaddress: '192.168.0.83', port: 443 }, { id: 'y' }])) as typeof fetch;
    assert.deepEqual(await discoverBridges(fetcher), ['192.168.0.83']);

    const before = '# Settings\nSECONDBRAIN_PORT=4310\n#   SECONDBRAIN_HUE_KEY=<example>\nSECONDBRAIN_HUE_BRIDGE=\n';
    assert.equal(
      setEnvValues(before, { SECONDBRAIN_HUE_BRIDGE: '192.168.0.83', SECONDBRAIN_HUE_KEY: 'a$&b' }),
      '# Settings\nSECONDBRAIN_PORT=4310\n#   SECONDBRAIN_HUE_KEY=<example>\nSECONDBRAIN_HUE_BRIDGE=192.168.0.83\nSECONDBRAIN_HUE_KEY=a$&b\n',
    );
    assert.equal(setEnvValues('A=1', { B: '2' }), 'A=1\nB=2\n');
    // A commented example line is not a setting.
    assert.equal(setEnvValues('#   B=example\n', { B: '2' }), '#   B=example\nB=2\n');
  });

  it('reuses an OpenHue CLI pairing', () => {
    assert.deepEqual(readOpenHueConfig('bridge: 192.168.0.83\nkey: test-key-not-real\n'), { bridge: '192.168.0.83', key: 'test-key-not-real' });
    assert.deepEqual(readOpenHueConfig('# OpenHue\r\nkey: "test-key-not-real"\r\nbridge: \'hue.local\'\r\n'), { bridge: 'hue.local', key: 'test-key-not-real' });
    assert.equal(readOpenHueConfig('bridge: 192.168.0.83\n'), null);
    assert.equal(readOpenHueConfig(''), null);
  });
});
