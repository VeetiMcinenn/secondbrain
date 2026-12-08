import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { ChatMessage } from '../../src/core/chat.ts';
import { createApp } from '../../src/server/app.ts';
import { Assistant, CHAT_ROUNDS, type AiConfig } from '../../src/server/ai.ts';
import type { ExternalOccurrence } from '../../src/server/subscriptions.ts';
import { HueService } from '../../src/server/hue.ts';
import { fakeBridge, IDS } from '../hue-fixture.ts';
import { openTestStore, type TestStore } from '../helpers.ts';

const KEY = 'test-key-not-real';
const ANTHROPIC: AiConfig = { provider: 'anthropic', model: 'test-model', baseUrl: 'https://api.anthropic.com', apiKey: KEY };
const OPENAI: AiConfig = { provider: 'openai', model: 'llama3.2', baseUrl: 'http://localhost:11434/v1', apiKey: null };
/** Tuesday 8.12.2026 15:00 in Helsinki. */
const NOW = Date.parse('2026-12-08T13:00:00Z');

const user = (text: string): ChatMessage => ({ role: 'user', parts: [{ kind: 'text', text }], at: '' });

const SISU: ExternalOccurrence = {
  uid: 'sisu|1|x',
  calendar: 'sisu',
  calendarName: 'Sisu',
  color: '#888',
  title: 'Ohjelmistotuotanto, Luennot',
  start: '2026-12-09T12:15',
  end: '2026-12-09T14:00',
  allDay: false,
  location: 'Exactum, B123',
} as ExternalOccurrence;

interface Call {
  url: string;
  body: any;
}

describe('assistant chat', () => {
  let t: TestStore;
  let calls: Call[];
  let script: ((call: Call) => unknown)[];
  let failure: Error | null;
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(input), body: JSON.parse(String(init?.body)) };
    calls.push(call);
    const next = script.shift();
    if (!next) throw new Error('the fake model ran out of replies');
    try {
      return Response.json(next(call));
    } catch (err) {
      failure ??= err as Error; // the assistant would report it as a network error
      throw err;
    }
  }) as typeof fetch;
  const assistant = (config = ANTHROPIC, hue: HueService | null = null) =>
    new Assistant(t.store, config, { fetch: fakeFetch, now: () => NOW, hue, external: (from, to) => (from <= '2026-12-09' && to >= '2026-12-09' ? [SISU] : []) });
  /** The JSON a tool returned to the model in the last call (Anthropic). */
  const toolResults = (call: Call) => call.body.messages.at(-1).content.map((c: any) => ({ ...JSON.parse(c.content), isError: c.is_error === true }));

  beforeEach(() => {
    t = openTestStore({ now: () => new Date(NOW) });
    calls = [];
    script = [];
    failure = null;
  });
  afterEach(() => {
    t.cleanup();
    if (failure) throw failure;
  });

  it("looks at tomorrow's agenda and shows it as a card with links", async () => {
    const lecture = t.store.create({ type: 'event', title: 'Study group', start: '2026-12-02T16:00', end: '2026-12-02T18:00', rrule: 'FREQ=WEEKLY;BYDAY=WE', props: { location: 'Kaisa-talo' } });
    const essay = t.store.create({ type: 'task', title: 'Submit essay', due: '2026-12-09T23:59' });
    t.store.create({ type: 'task', title: 'Overdue thing', due: '2026-12-01' });
    t.store.create({ type: 'task', title: 'Later', due: '2026-12-20' });
    script = [
      () => ({ content: [{ type: 'tool_use', id: 't1', name: 'agenda', input: { from: '2026-12-09', to: '2026-12-09' } }], stop_reason: 'tool_use' }),
      (call) => {
        const [agenda] = toolResults(call);
        const refOf = (title: string) => [...agenda.events, ...agenda.tasks].find((e: any) => e.title === title).ref;
        return {
          content: [{ type: 'tool_use', id: 't2', name: 'show_items', input: { title: 'Tomorrow', refs: [refOf('Ohjelmistotuotanto, Luennot'), refOf('Study group'), refOf('Submit essay'), 'r99'] } }],
          stop_reason: 'tool_use',
        };
      },
      (call) => {
        assert.deepEqual(toolResults(call)[0], { shown: 3, unknown_refs: ['r99'], isError: false });
        return { content: [{ type: 'text', text: 'A busy day: the [essay](ref:r4) is due at 23:59, and see [[Nonexistent note]].' }], stop_reason: 'end_turn' };
      },
    ];
    const { message, steps } = await assistant().chat([user('What do I have tomorrow?')]);
    assert.deepEqual(steps, ['agenda', 'show_items']);

    // What the model saw from the agenda: own repeating event, Sisu, the task due tomorrow (no overdue: today is not in range).
    const agenda = toolResults(calls[1])[0];
    assert.deepEqual(agenda.events.map((e: any) => [e.ref, e.title, e.start, e.calendar ?? null, e.location]), [
      ['r1', 'Ohjelmistotuotanto, Luennot', '2026-12-09T12:15', 'Sisu', 'Exactum, B123'],
      ['r2', 'Study group', '2026-12-09T16:00', null, 'Kaisa-talo'],
    ]);
    assert.deepEqual(agenda.tasks.map((x: any) => [x.ref, x.title]), [['r3', 'Submit essay']]);

    assert.equal(message.role, 'assistant');
    assert.deepEqual(message.parts.map((p) => p.kind), ['items', 'text']);
    const card = message.parts[0];
    assert.ok(card.kind === 'items');
    assert.equal(card.title, 'Tomorrow');
    assert.deepEqual(card.entries.map((e) => [e.id, e.title, e.start, e.calendar]), [
      [null, 'Ohjelmistotuotanto, Luennot', '2026-12-09T12:15', 'Sisu'],
      [lecture.id, 'Study group', '2026-12-09T16:00', null],
      [essay.id, 'Submit essay', null, null],
    ]);
    // r4 was never handed out (refs are per answer), so it is plain text; made-up [[links]] too.
    const text = message.parts[1];
    assert.ok(text.kind === 'text');
    assert.equal(text.text, 'A busy day: the essay is due at 23:59, and see Nonexistent note.');

    // The request: tools offered, the date in the system prompt, the key in the header only.
    assert.deepEqual(calls[0].body.tools.map((x: any) => x.name), ['agenda', 'search', 'get_item', 'show_items', 'create_task', 'create_event', 'delete_item', 'create_note']);
    assert.match(calls[0].body.system, /Tuesday 2026-12-08 15:00/);
    assert.ok(!JSON.stringify(calls.map((c) => c.body)).includes(KEY));
  });

  it('creates an event and a task, linking the reply to them', async () => {
    t.store.create({ type: 'project', title: 'Thesis' });
    script = [
      () => ({
        content: [
          { type: 'tool_use', id: 'a', name: 'create_event', input: { title: 'Dentist', start: '2026-12-10T09:30', location: 'Kamppi' } },
          { type: 'tool_use', id: 'b', name: 'create_task', input: { title: 'Email supervisor', due: '2026-12-11', priority: 1, parent: 'Thesis' } },
          { type: 'tool_use', id: 'c', name: 'create_task', input: { title: 'Bad', due: 'friday' } },
        ],
        stop_reason: 'tool_use',
      }),
      (call) => {
        const [event, task, bad] = toolResults(call);
        assert.equal(bad.isError, true);
        assert.match(bad.error, /due must be YYYY-MM-DD/);
        return { content: [{ type: 'text', text: `Added the [dentist](item:${event.created.id}) and [the email](ref:${task.created.ref}).` }], stop_reason: 'end_turn' };
      },
    ];
    const { message } = await assistant().chat([user('Dentist Thursday 9.30 at Kamppi, and remind me to email my supervisor by Friday, high priority')]);
    const dentist = t.store.all().find((i) => i.title === 'Dentist')!;
    const email = t.store.all().find((i) => i.title === 'Email supervisor')!;
    assert.deepEqual([dentist.type, dentist.start, dentist.end, dentist.props.location], ['event', '2026-12-10T09:30', '2026-12-10T10:30', 'Kamppi']);
    assert.deepEqual([email.type, email.due, email.priority, t.store.get(email.parentId!)?.title], ['task', '2026-12-11', 3, 'Thesis']);
    assert.equal(t.store.all().filter((i) => i.title === 'Bad').length, 0);
    assert.deepEqual(message.parts.slice(0, 2), [
      { kind: 'created', id: dentist.id, itemType: 'event', title: 'Dentist', when: '2026-12-10T09:30 – 2026-12-10T10:30' },
      { kind: 'created', id: email.id, itemType: 'task', title: 'Email supervisor', when: '2026-12-11' },
    ]);
    assert.deepEqual(message.parts[2], { kind: 'text', text: `Added the [dentist](#/item/${dentist.id}) and [the email](#/item/${email.id}).` });
  });

  it('searches and reads an item, and replays earlier turns', async () => {
    const scrum = t.store.create({ type: 'note', title: 'Scrum basics', body: 'Sprints last one to four weeks. The product owner orders the backlog.' });
    script = [
      () => ({ content: [{ type: 'tool_use', id: 's', name: 'search', input: { query: 'sprint', type: 'note' } }], stop_reason: 'tool_use' }),
      (call) => {
        const [found] = toolResults(call);
        assert.deepEqual(found.results.map((r: any) => [r.title, r.id]), [['Scrum basics', scrum.id]]);
        assert.match(found.results[0].snippet, /Sprints last/);
        return { content: [{ type: 'tool_use', id: 'g', name: 'get_item', input: { id: found.results[0].ref } }], stop_reason: 'tool_use' };
      },
      (call) => {
        assert.match(toolResults(call)[0].body, /product owner/);
        return { content: [{ type: 'text', text: 'One to four weeks.' }], stop_reason: 'end_turn' };
      },
    ];
    const earlier: ChatMessage[] = [user('Hi'), { role: 'assistant', parts: [{ kind: 'text', text: 'Hello! See [Scrum](#/item/x1).' }], at: '' }];
    await assistant().chat([...earlier, user('How long is a sprint?')]);
    assert.deepEqual(calls[0].body.messages.map((m: any) => [m.role, m.content]), [
      ['user', 'Hi'],
      ['assistant', 'Hello! See [Scrum](item:x1).'],
      ['user', 'How long is a sprint?'],
    ]);
  });

  it('stops after a few rounds of tool calls', async () => {
    script = Array.from({ length: CHAT_ROUNDS }, (_, i) => () => ({
      content: [
        { type: 'text', text: i === 0 ? 'Looking.' : '' },
        { type: 'tool_use', id: `x${i}`, name: 'search', input: { query: 'nothing' } },
      ],
      stop_reason: 'tool_use',
    }));
    const { message } = await assistant().chat([user('Loop forever')]);
    assert.equal(calls.length, CHAT_ROUNDS);
    assert.deepEqual(message.parts, [{ kind: 'text', text: 'Looking.' }]);
  });

  it('speaks the OpenAI-style tool format too (OpenAI, Ollama, LM Studio)', async () => {
    t.store.create({ type: 'event', title: 'Gym', start: '2026-12-08T18:00', end: '2026-12-08T19:00' });
    script = [
      () => ({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'agenda', arguments: '{"from":"2026-12-08","to":"2026-12-08"}' } }, { id: 'c2', type: 'function', function: { name: 'search', arguments: '{oops' } }] } }] }),
      (call) => {
        const msgs = call.body.messages;
        assert.equal(msgs[0].role, 'system');
        const [agenda, broken] = msgs.slice(-2);
        assert.equal(agenda.role, 'tool');
        assert.equal(JSON.parse(agenda.content).events[0].title, 'Gym');
        assert.deepEqual(JSON.parse(broken.content), { error: 'arguments were not valid JSON' });
        return { choices: [{ message: { content: '<think>easy</think>Just [Gym](ref:r1) at 18:00.' } }] };
      },
    ];
    const { message } = await assistant(OPENAI).chat([user('Today?')]);
    assert.equal(calls[0].url, 'http://localhost:11434/v1/chat/completions');
    assert.equal(calls[0].body.tools[0].type, 'function');
    const gym = t.store.all().find((i) => i.title === 'Gym')!;
    assert.deepEqual(message.parts, [{ kind: 'text', text: `Just [Gym](#/item/${gym.id}) at 18:00.` }]);
  });

  it('over the API: checks the conversation, and is off without a provider', async () => {
    const call = (app: ReturnType<typeof createApp>, body: unknown) =>
      app.request('http://127.0.0.1:4310/api/ai/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await call(createApp({ store: t.store, port: 4310 }), { messages: [user('Hi')] })).status, 503);

    const app = createApp({ store: t.store, port: 4310, assistant: assistant() });
    const bad = await call(app, { messages: [user('Hi'), { role: 'assistant', parts: [{ kind: 'text', text: 'x' }] }] });
    assert.equal(bad.status, 400);
    assert.match(((await bad.json()) as { error: string }).error, /must be yours/);

    script = [() => ({ content: [{ type: 'text', text: 'Hei!' }], stop_reason: 'end_turn' })];
    const res = await call(app, { messages: [user('Moi')] });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { message: ChatMessage; steps: string[] };
    assert.deepEqual(body.message.parts, [{ kind: 'text', text: 'Hei!' }]);
    assert.equal(body.message.at, new Date(NOW).toISOString());
  });
  it('removes one occurrence of a repeating event, a whole item, and refuses subscribed events', async () => {
    const gym = t.store.create({ type: 'event', title: 'Gym', start: '2026-12-01T17:00', end: '2026-12-01T18:00', rrule: 'FREQ=WEEKLY;BYDAY=TU,TH' });
    const dentist = t.store.create({ type: 'event', title: 'Dentist', start: '2026-12-10T09:30', end: '2026-12-10T10:30' });
    script = [
      () => ({ content: [{ type: 'tool_use', id: 'a', name: 'agenda', input: { from: '2026-12-08', to: '2026-12-10' } }], stop_reason: 'tool_use' }),
      (call) => {
        const [agenda] = toolResults(call);
        const ref = (title: string, start: string) => agenda.events.find((e: any) => e.title === title && e.start === start).ref;
        return {
          content: [
            { type: 'tool_use', id: 'b', name: 'delete_item', input: { ref: ref('Gym', '2026-12-10T17:00') } },
            { type: 'tool_use', id: 'c', name: 'delete_item', input: { ref: ref('Gym', '2026-12-10T17:00'), scope: 'this' } },
            { type: 'tool_use', id: 'd', name: 'delete_item', input: { ref: ref('Dentist', '2026-12-10T09:30') } },
            { type: 'tool_use', id: 'e', name: 'delete_item', input: { ref: ref('Ohjelmistotuotanto, Luennot', '2026-12-09T12:15') } },
            { type: 'tool_use', id: 'f', name: 'delete_item', input: { ref: gym.id, scope: 'this' } },
          ],
          stop_reason: 'tool_use',
        };
      },
      (call) => {
        const [unscoped, one, whole, sisu, byId] = toolResults(call);
        assert.match(unscoped.error, /repeats.*Ask the user/);
        assert.deepEqual(one.removed, { title: 'Gym', occurrence: '2026-12-10T17:00', the_rest_of_the_series: 'kept' });
        assert.equal(whole.removed.title, 'Dentist');
        assert.match(sisu.error, /subscribed calendar Sisu.*read-only/);
        assert.match(byId.error, /use the ref agenda returned/);
        return { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' };
      },
    ];
    const { message } = await assistant().chat([user('Remove Thursday gym and the dentist, and the Ohtu lecture')]);
    assert.deepEqual(t.store.get(gym.id)!.exdates, ['2026-12-10T17:00']);
    assert.equal(t.store.get(gym.id)!.deletedAt, null, 'the rest of the series stays');
    assert.ok(t.store.get(dentist.id)!.deletedAt, 'in the trash');
    assert.deepEqual(message.parts.slice(0, 2), [
      { kind: 'deleted', id: gym.id, itemType: 'event', title: 'Gym', when: '2026-12-10T17:00', occurrence: '2026-12-10T17:00' },
      { kind: 'deleted', id: dentist.id, itemType: 'event', title: 'Dentist', when: '2026-12-10T09:30 – 2026-12-10T10:30', occurrence: null },
    ]);
    // Restoring works the usual way.
    t.store.restore(dentist.id);
    assert.equal(t.store.get(dentist.id)!.deletedAt, null);
  });

  it('controls the lights: rooms, single lights, colours, scenes and all', async () => {
    const bridge = fakeBridge();
    const hue = new HueService({ base: 'https://192.168.0.83', key: KEY }, { request: bridge.request, now: () => NOW });
    script = [
      () => ({
        content: [
          { type: 'tool_use', id: 'a', name: 'set_lights', input: { target: 'työhuone', brightness: 40, white: 'warm' } },
          { type: 'tool_use', id: 'b', name: 'set_lights', input: { target: 'Sohvan lamppu', color: 'sininen' } },
          { type: 'tool_use', id: 'c', name: 'set_lights', input: { target: 'Kattovalo', color: 'red' } },
          { type: 'tool_use', id: 'd', name: 'set_lights', input: { target: 'Keittiö', on: false } },
          { type: 'tool_use', id: 'e', name: 'set_lights', input: { target: 'työpöydän spotti', on: false } },
          { type: 'tool_use', id: 'f', name: 'light_scene', input: { scene: 'rentoutuminen' } },
          { type: 'tool_use', id: 'g', name: 'set_lights', input: { target: 'all', on: false } },
        ],
        stop_reason: 'tool_use',
      }),
      (call) => {
        const [office, couch, ceiling, kitchen, spots, scene, all] = toolResults(call);
        assert.deepEqual(office.done, { target: 'Työhuone', kind: 'room', on: true, brightness: 40 });
        assert.deepEqual(couch.done, { target: 'Sohvan lamppu', kind: 'light', on: true });
        assert.match(ceiling.error, /Kattovalo cannot show colours/);
        assert.match(kitchen.error, /No room, zone or light called "Keittiö". There are: .*Olohuone \(room\)/);
        assert.match(spots.error, /matches several: Työpöydän spotti 1, Työpöydän spotti 2/);
        assert.deepEqual(scene.done, { scene: 'Rentoutuminen', room: 'Olohuone' });
        assert.equal(all.done.kind, 'all');
        return { content: [{ type: 'text', text: 'Valot säädetty.' }], stop_reason: 'end_turn' };
      },
    ];
    const { message } = await assistant(ANTHROPIC, hue).chat([user('Työhuoneeseen lämmin 40 %, sohvalle sininen, rentoutuminen olohuoneeseen ja sitten kaikki pois')]);

    // What reached the bridge.
    const puts = bridge.calls.filter((c) => c.method === 'PUT').map((c) => [c.path.split('/').slice(-2).join('/'), c.body]);
    assert.deepEqual(puts[0], [`grouped_light/${IDS.gOffice}`, { dimming: { brightness: 40 }, color_temperature: { mirek: 454 }, on: { on: true } }]);
    assert.equal(puts[1][0], `light/${IDS.couch}`);
    assert.ok((puts[1][1] as any).color.xy.x < 0.2, 'blue');
    assert.deepEqual(puts.slice(2).map((p) => p[0]), [`scene/${IDS.relax}`, `grouped_light/${IDS.gAll}`]);
    assert.deepEqual(puts[3][1], { on: { on: false } });

    // One card with every change, in order.
    const card = message.parts[0];
    assert.ok(card.kind === 'lights');
    assert.deepEqual(card.changes.map((c) => [c.name, c.what, c.on, c.brightness, c.scene]), [
      ['Työhuone', 'room', true, 40, null],
      ['Sohvan lamppu', 'light', true, 60, null],
      ['Olohuone', 'scene', true, null, 'Rentoutuminen'],
      ['all', 'all', false, null, null],
    ]);
    assert.equal(card.changes[1].color, '#0a84ff');
    // The model was told it can control lights.
    assert.ok(calls[0].body.tools.some((x: any) => x.name === 'set_lights'));
    assert.match(calls[0].body.system, /Philips Hue lights/);
  });

  it('offers no light tools without Hue, and passes bridge warnings on', async () => {
    script = [() => ({ content: [{ type: 'text', text: 'Hi' }], stop_reason: 'end_turn' })];
    await assistant().chat([user('Hi')]);
    assert.ok(!calls[0].body.tools.some((x: any) => /light/.test(x.name)));
    assert.doesNotMatch(calls[0].body.system, /Philips Hue/);

    const bridge = fakeBridge();
    // The bridge answers 207 when a bulb is unreachable (e.g. switched off at the wall).
    bridge.fail((c) => (c.method === 'PUT' ? { status: 207, text: JSON.stringify({ errors: [{ description: 'device (Yöpöydän valo) is unreachable' }], data: [] }) } : null));
    const hue = new HueService({ base: 'https://192.168.0.83', key: KEY }, { request: bridge.request, now: () => NOW });
    calls = [];
    script = [
      () => ({ content: [{ type: 'tool_use', id: 'a', name: 'set_lights', input: { target: 'makuuhuone', on: true } }], stop_reason: 'tool_use' }),
      (call) => {
        assert.match(toolResults(call)[0].warnings[0], /unreachable/);
        return { content: [{ type: 'text', text: 'The bedside lamp did not answer.' }], stop_reason: 'end_turn' };
      },
    ];
    const { message } = await assistant(ANTHROPIC, hue).chat([user('Bedroom on')]);
    const card = message.parts[0];
    assert.ok(card.kind === 'lights' && /unreachable/.test(card.warnings[0]));
  });
});
