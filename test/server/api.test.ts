import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/server/app.ts';
import { openTestStore, type TestStore } from '../helpers.ts';

const BASE = 'http://127.0.0.1:4310';
let t: TestStore;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  t = openTestStore();
  app = createApp({ store: t.store, port: 4310 });
});
afterEach(() => t.cleanup());

const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(`${BASE}${path}`, {
    method,
    headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe('API security', () => {
  it('answers only requests addressed to this machine', async () => {
    assert.equal((await app.request('http://localhost:4310/api/health')).status, 200);
    assert.equal((await app.request('http://attacker.example:4310/api/health')).status, 403);
  });

  it('refuses cross-site and non-JSON writes', async () => {
    const evil = await send('POST', '/api/capture', { text: 'x' }, { origin: 'https://evil.example' });
    assert.equal(evil.status, 403);
    const form = await app.request(`${BASE}/api/capture`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'text=x',
    });
    assert.equal(form.status, 415);
    assert.equal(t.store.all().length, 0);
  });

  it('limits request bodies before reading them', async () => {
    const big = 'x'.repeat(6 * 1024 * 1024);
    const capture = await send('POST', '/api/capture', { text: big });
    assert.deepEqual([capture.status, await capture.json()], [413, { error: 'Request body too large' }]);
    assert.equal(t.store.all().length, 0);
    assert.equal((await send('POST', '/api/capture', { text: 'x'.repeat(1024 * 1024) })).status, 201, 'a 1 MB note is fine');
    // Imports may be larger (a whole calendar or a folder of notes).
    assert.equal((await send('POST', '/api/import/ics', { text: big })).status, 400, 'past the limit, refused as not an .ics');
    // A streamed body without content-length stops at the limit too.
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(1024 * 1024).fill(32));
      },
    });
    const streamed = await app.request(`${BASE}/api/capture`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: endless, duplex: 'half' } as RequestInit);
    assert.equal(streamed.status, 413);
    assert.ok(pulled <= 8, `read ${pulled} MB`);
  });
});

describe('API items', () => {
  it('creates, reads, updates and deletes items', async () => {
    const created = await send('POST', '/api/items', { type: 'task', title: 'Pay rent', due: '2026-12-31' });
    assert.equal(created.status, 201);
    const { item } = (await created.json()) as { item: { id: string } };

    const fetched = (await (await send('GET', `/api/items/${item.id}`)).json()) as { item: { title: string }; file: string };
    assert.equal(fetched.item.title, 'Pay rent');
    assert.equal(fetched.file, 'Tasks/Pay rent.md');

    const patched = await send('PATCH', `/api/items/${item.id}`, { status: 'done' });
    assert.equal(((await patched.json()) as { item: { status: string } }).item.status, 'done');

    assert.equal((await send('DELETE', `/api/items/${item.id}`)).status, 204);
    assert.equal((await send('GET', `/api/items/${item.id}`)).status, 404);
    assert.equal(((await (await send('GET', '/api/trash')).json()) as unknown[]).length, 1);
  });

  it('reports validation errors with the field name', async () => {
    const res = await send('POST', '/api/items', { type: 'task', due: 'tomorrow' });
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { field: string }).field, 'due');
  });

  it('answers wrong field types with 400 and the field name', async () => {
    const note = ((await (await send('POST', '/api/items', { type: 'note', title: 'Typed' })).json()) as { item: { id: string } }).item;
    const cases: [string, string, Record<string, unknown>, string][] = [
      ['POST', '/api/items', { type: 'note', title: 123 }, 'title'],
      ['POST', '/api/items', { type: 'task', title: 'x', parentTitle: 5 }, 'parentTitle'],
      ['POST', '/api/items', { type: 'note', title: 'x', status: 5 }, 'status'],
      ['POST', '/api/items', { type: 'note', title: 'x', inbox: 'yes' }, 'inbox'],
      ['POST', '/api/items', { type: 'note', title: 'x', tags: [1, null] }, 'tags'],
      ['PATCH', `/api/items/${note.id}`, { title: 5 }, 'title'],
    ];
    for (const [method, path, body, field] of cases) {
      const res = await send(method, path, body);
      assert.equal(res.status, 400, `${method} ${JSON.stringify(body)}`);
      assert.equal(((await res.json()) as { field: string }).field, field);
    }
    assert.equal(t.store.all().length, 1);
  });

  it('sets timestamps itself and ignores the client\'s', async () => {
    const created = await send('POST', '/api/items', { type: 'event', title: 'Stamp', start: '2026-12-11T10:00', createdAt: 'yesterday', updatedAt: '9999-01-01T00:00:00Z' });
    assert.equal(created.status, 201);
    const { item } = (await created.json()) as { item: { id: string; createdAt: string; updatedAt: string } };
    assert.ok(Number.isFinite(Date.parse(item.createdAt)) && item.createdAt.startsWith('2026-'));
    assert.ok(item.updatedAt.startsWith('2026-'));
    assert.equal((await send('PATCH', `/api/items/${item.id}`, { body: 'z', updatedAt: { a: 1 } })).status, 200);
    const task = ((await (await send('POST', '/api/items', { type: 'task', title: 'Stamped task' })).json()) as { item: { id: string } }).item;
    const done = (await (await send('PATCH', `/api/items/${task.id}`, { status: 'done', completedAt: 'whenever' })).json()) as { item: { completedAt: string } };
    assert.ok(done.item.completedAt.startsWith('2026-'));
    assert.equal((await send('GET', '/api/export/calendar.ics')).status, 200);
  });

  it('deletes forever only items in the trash, and restores subtasks with their parent', async () => {
    const note = ((await (await send('POST', '/api/items', { type: 'note', title: 'Live purge', body: 'keep' })).json()) as { item: { id: string } }).item;
    assert.equal((await send('DELETE', `/api/trash/${note.id}`)).status, 409);
    assert.equal((await send('GET', `/api/items/${note.id}`)).status, 200);
    assert.equal((await send('DELETE', `/api/items/${note.id}`)).status, 204);
    assert.equal((await send('DELETE', `/api/trash/${note.id}`)).status, 204);

    const parent = ((await (await send('POST', '/api/items', { type: 'task', title: 'Parent task' })).json()) as { item: { id: string } }).item;
    const child = ((await (await send('POST', '/api/items', { type: 'task', title: 'Child task', parentId: parent.id })).json()) as { item: { id: string } }).item;
    assert.equal((await send('DELETE', `/api/items/${parent.id}`)).status, 204);
    assert.equal((await send('GET', `/api/items/${child.id}`)).status, 404);
    assert.equal((await send('POST', `/api/items/${parent.id}/restore`, {})).status, 200);
    assert.equal((await send('GET', `/api/items/${child.id}`)).status, 200);
  });

  it('captures to the inbox and returns everything in bootstrap', async () => {
    assert.equal((await send('POST', '/api/capture', { text: 'Idea: weekly review on Fridays' })).status, 201);
    const boot = (await (await send('GET', '/api/bootstrap')).json()) as {
      items: { inbox: boolean }[];
      settings: Record<string, unknown>;
      tz: string;
    };
    assert.equal(boot.items.length, 1);
    assert.ok(boot.items[0].inbox);
    assert.equal(boot.tz, 'Europe/Helsinki');
    assert.equal(boot.settings.language, 'auto');
  });

  it('links items and lists backlinks', async () => {
    const a = t.store.create({ title: 'A' });
    const b = t.store.create({ title: 'B' });
    assert.equal((await send('POST', '/api/links', { sourceId: a.id, type: 'related', targetId: b.id })).status, 201);
    const detail = (await (await send('GET', `/api/items/${b.id}`)).json()) as { backlinks: { type: string }[] };
    assert.deepEqual(detail.backlinks.map((x) => x.type), ['related']);
    const del = await send('DELETE', `/api/links?sourceId=${a.id}&type=related&targetId=${b.id}`);
    assert.equal(del.status, 204);
    assert.equal(t.store.linksFrom(a.id).length, 0);
  });

  it('stores settings', async () => {
    const res = await send('PATCH', '/api/settings', { language: 'fi', theme: 'dark' });
    const settings = (await res.json()) as Record<string, unknown>;
    assert.equal(settings.language, 'fi');
    assert.equal(t.store.settings().theme, 'dark');
  });
});

describe('API search', () => {
  it('finds items, highlights matches and reports filters it did not understand', async () => {
    t.store.create({ type: 'note', title: 'Kesämökki', body: 'Sauna lämpiää lauantaina.' });
    t.store.create({ type: 'task', title: 'Buy sauna whisks' });
    const res = await send('GET', `/api/search?q=${encodeURIComponent('sauna type:note type:banana')}`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { total: number; warnings: string[]; hits: { id: string; snippet: string | null }[] };
    assert.equal(body.total, 1);
    assert.match(body.hits[0].snippet ?? '', /\u0001Sauna\u0002/);
    assert.deepEqual(body.warnings, ['type:banana']);
  });
});
