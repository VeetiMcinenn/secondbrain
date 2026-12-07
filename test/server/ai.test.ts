import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import { aiConfigFromEnv, Assistant, type AiConfig } from '../../src/server/ai.ts';
import { openTestStore, type TestStore } from '../helpers.ts';

const KEY = 'test-key-not-real';
const ANTHROPIC: AiConfig = { provider: 'anthropic', model: 'test-model', baseUrl: 'https://api.anthropic.com', apiKey: KEY };
const LONG = 'Scrum organises work into sprints of one to four weeks. '.repeat(8);

interface Call {
  url: string;
  headers: Record<string, string>;
  body: any;
}

describe('the AI assistant', () => {
  let t: TestStore;
  let calls: Call[];
  let reply: (call: Call) => Response;
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(input), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) };
    calls.push(call);
    return reply(call);
  }) as typeof fetch;
  const anthropicText = (text: string) => () => Response.json({ content: [{ type: 'text', text }] });

  beforeEach(() => {
    t = openTestStore();
    calls = [];
    reply = anthropicText('ok');
  });
  afterEach(() => t.cleanup());

  it('is configured from the environment, and off without a provider', () => {
    assert.deepEqual(aiConfigFromEnv({}), { config: null, problem: null });
    assert.match(aiConfigFromEnv({ SECONDBRAIN_AI_PROVIDER: 'gemini' }).problem!, /must be "anthropic" or "openai"/);
    assert.match(aiConfigFromEnv({ SECONDBRAIN_AI_PROVIDER: 'anthropic' }).problem!, /SECONDBRAIN_AI_MODEL is not set/);
    assert.match(aiConfigFromEnv({ SECONDBRAIN_AI_PROVIDER: 'anthropic', SECONDBRAIN_AI_MODEL: 'm' }).problem!, /API_KEY is not set/);
    assert.deepEqual(aiConfigFromEnv({ SECONDBRAIN_AI_PROVIDER: 'Anthropic', SECONDBRAIN_AI_MODEL: 'm', ANTHROPIC_API_KEY: KEY }).config, {
      provider: 'anthropic',
      model: 'm',
      baseUrl: 'https://api.anthropic.com',
      apiKey: KEY,
    });
    const local = aiConfigFromEnv({ SECONDBRAIN_AI_PROVIDER: 'openai', SECONDBRAIN_AI_MODEL: 'llama3.2', SECONDBRAIN_AI_BASE_URL: 'http://localhost:11434/v1/' });
    assert.deepEqual(local.config, { provider: 'openai', model: 'llama3.2', baseUrl: 'http://localhost:11434/v1', apiKey: null });
    assert.deepEqual(new Assistant(t.store, local.config).info(), { enabled: true, provider: 'openai', model: 'llama3.2', host: 'localhost:11434', local: true });
    assert.deepEqual(new Assistant(t.store, null, { problem: 'x' }).info(), { enabled: false, problem: 'x' });
  });

  it('talks to Anthropic and to OpenAI-style servers', async () => {
    const anthropic = new Assistant(t.store, ANTHROPIC, { fetch: fakeFetch });
    assert.equal(await anthropic.complete({ system: 'S', user: 'U' }, 50), 'ok');
    assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(calls[0].headers['x-api-key'], KEY);
    assert.equal(calls[0].headers['anthropic-version'], '2023-06-01');
    assert.deepEqual(calls[0].body, { model: 'test-model', max_tokens: 50, system: 'S', messages: [{ role: 'user', content: 'U' }] });

    reply = () => Response.json({ choices: [{ message: { content: '<think>hmm</think>\nHello' } }] });
    const openai = new Assistant(t.store, { provider: 'openai', model: 'gpt-x', baseUrl: 'https://api.openai.com/v1', apiKey: KEY }, { fetch: fakeFetch });
    assert.equal(await openai.complete({ system: 'S', user: 'U' }), 'Hello');
    assert.equal(calls[1].url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(calls[1].headers.authorization, `Bearer ${KEY}`);
    assert.deepEqual(calls[1].body.messages, [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }]);
    const local = new Assistant(t.store, { provider: 'openai', model: 'llama', baseUrl: 'http://localhost:11434/v1', apiKey: null }, { fetch: fakeFetch });
    await local.complete({ system: 'S', user: 'U' });
    assert.equal(calls[2].headers.authorization, undefined);
  });

  it('explains failures without revealing the key', async () => {
    const a = new Assistant(t.store, ANTHROPIC, { fetch: fakeFetch });
    const failWith = async (status: number, body: unknown) => {
      reply = () => Response.json(body, { status });
      return a.complete({ system: 'S', user: 'U' }).then(
        () => assert.fail('expected an error'),
        (err: Error) => err.message,
      );
    };
    assert.match(await failWith(401, {}), /API key was not accepted/);
    assert.match(await failWith(404, {}), /model "test-model" was not found/);
    assert.match(await failWith(429, {}), /rate limiting/);
    const echoed = await failWith(500, { error: { message: `bad request for key ${KEY}` } });
    assert.match(echoed, /answered 500: bad request for key …/);
    assert.ok(!echoed.includes(KEY));
    reply = () => {
      throw new TypeError('fetch failed');
    };
    assert.match(await a.complete({ system: 'S', user: 'U' }).catch((e: Error) => e.message), /Could not reach api\.anthropic\.com/);
    await assert.rejects(new Assistant(t.store, null).complete({ system: 'S', user: 'U' }), /assistant is off/);
  });

  it('summarizes, suggests links and answers questions from the store', async () => {
    const scrum = t.store.create({ type: 'note', title: 'Scrum', body: LONG });
    const kanban = t.store.create({ type: 'note', title: 'Kanban', body: 'Another agile method; compare with scrum sprints.' });
    const linked = t.store.create({ type: 'note', title: 'Sprint review', body: 'A scrum event. [[Scrum]]' });
    t.store.create({ type: 'note', title: 'Banana bread', body: 'Flour, bananas, sugar.' });
    const essay = t.store.create({ type: 'task', title: 'Scrum essay', due: t.store.today() });
    const a = new Assistant(t.store, ANTHROPIC, { fetch: fakeFetch });

    reply = anthropicText('- Sprints of 1–4 weeks');
    assert.deepEqual(await a.summarize(scrum.id), { summary: '- Sprints of 1–4 weeks' });
    assert.match(calls[0].body.messages[0].content, /^<item title="Scrum" type="note">\n/);
    await assert.rejects(a.summarize(kanban.id), /too short/);

    reply = (call) => {
      const user: string = call.body.messages[0].content;
      assert.ok(user.includes('Kanban') && user.includes('Scrum essay'), 'related items are candidates');
      assert.ok(!user.includes('Sprint review'), 'already linked items are not');
      assert.ok(!user.includes('Banana'), 'unrelated items are not');
      const n = user.split('\n').find((l) => l.includes('] Kanban'))!.match(/\[(\d+)\]/)![1];
      return Response.json({ content: [{ type: 'text', text: `[{"n": ${n}, "reason": "both agile"}]` }] });
    };
    assert.deepEqual(await a.suggestLinks(scrum.id), { suggestions: [{ id: kanban.id, title: 'Kanban', type: 'note', reason: 'both agile' }] });
    assert.ok(linked.id);

    reply = (call) => {
      const user: string = call.body.messages[0].content;
      assert.match(user, /- due \d{4}-\d{2}-\d{2}: Scrum essay \(todo\)/);
      return Response.json({ content: [{ type: 'text', text: 'Write the [[Scrum essay]]; see [[Scrum]] and [[Made up]].' }] });
    };
    const answer = await a.ask('What should I do about scrum?');
    assert.equal(answer.answer, 'Write the [[Scrum essay]]; see [[Scrum]] and Made up.');
    assert.deepEqual(answer.sources.map((s) => s.id), [essay.id, scrum.id]);
  });

  it('works over the API, and is off by default', async () => {
    t.store.create({ type: 'note', title: 'Scrum', body: LONG });
    const off = createApp({ store: t.store, port: 4310 });
    const post = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
      app.request(`http://127.0.0.1:4310${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.deepEqual(await (await off.request('http://127.0.0.1:4310/api/ai')).json(), { enabled: false });
    assert.equal((await post(off, '/api/ai/ask', { question: 'hi' })).status, 503);

    const app = createApp({ store: t.store, port: 4310, assistant: new Assistant(t.store, ANTHROPIC, { fetch: fakeFetch }) });
    const boot = (await (await app.request('http://127.0.0.1:4310/api/bootstrap')).json()) as { ai: unknown };
    assert.deepEqual(boot.ai, { enabled: true, provider: 'anthropic', model: 'test-model', host: 'api.anthropic.com', local: false });
    assert.ok(!JSON.stringify(boot).includes(KEY));
    reply = anthropicText('Sprints, see [[Scrum]].');
    const res = await post(app, '/api/ai/ask', { question: 'How long is a sprint?' });
    assert.deepEqual(((await res.json()) as { sources: { title: string }[] }).sources.map((s) => s.title), ['Scrum']);
    assert.equal((await post(app, '/api/ai/ask', { question: '  ' })).status, 400);
    reply = () => Response.json({}, { status: 401 });
    const failed = await post(app, '/api/ai/ask', { question: 'Sprint?' });
    assert.equal(failed.status, 502);
    assert.match(((await failed.json()) as { error: string }).error, /API key was not accepted/);
    assert.equal((await post(app, '/api/ai/summarize', { id: 'nope' })).status, 404);
  });
});
