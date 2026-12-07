import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildItem } from '../../src/core/items.ts';
import type { Item, ItemInput, Link } from '../../src/core/types.ts';
import { bounds, buildGraph, layoutGraph, neighbours } from '../../src/web/lib/graph.ts';

let n = 0;
const make = (input: ItemInput): Item => buildItem(input, `01kj${String(n++).padStart(22, '0')}`, '2026-12-01T10:00:00.000Z');

const thesis = make({ type: 'project', title: 'Thesis' });
const lit = make({ type: 'note', title: 'Literature review' });
const method = make({ type: 'note', title: 'Method' });
const matti = make({ type: 'person', title: 'Matti' });
const task = make({ type: 'task', title: 'Write chapter 2' });
const lonely = make({ type: 'note', title: 'Lonely idea' });
const items = [thesis, lit, method, matti, task, lonely];
const link = (source: Item, target: Item | null, type = 'mention'): Link => ({ sourceId: source.id, type, targetId: target?.id ?? null, targetTitle: target?.title ?? 'Ghost' });
const links = new Map<string, Link[]>([
  [lit.id, [link(lit, thesis), link(lit, method), link(lit, null)]],
  [method.id, [link(method, lit, 'related')]],
  [task.id, [link(task, thesis, 'parent'), link(task, matti)]],
]);
const linksOf = (id: string) => links.get(id) ?? [];
const ids = (g: { nodes: { item: Item }[] }) => g.nodes.map((x) => x.item.title).sort();

describe('graph', () => {
  it('joins links in both directions into one edge and skips ghost links and orphans', () => {
    const g = buildGraph(items, linksOf);
    assert.deepEqual(ids(g), ['Literature review', 'Matti', 'Method', 'Thesis', 'Write chapter 2']);
    assert.equal(g.edges.length, 4);
    const pair = g.edges.find((e) => [e.source, e.target].includes(method.id))!;
    assert.deepEqual(pair.kinds.sort(), ['mention', 'related']);
    assert.equal(g.nodes[0].degree, 2);
    assert.ok(ids(buildGraph(items, linksOf, { orphans: true })).includes('Lonely idea'));
  });

  it('filters by type and focuses on an item’s neighbourhood', () => {
    assert.deepEqual(ids(buildGraph(items, linksOf, { types: new Set(['note']) })), ['Literature review', 'Method']);
    assert.deepEqual(ids(buildGraph(items, linksOf, { focus: matti.id, depth: 1 })), ['Matti', 'Write chapter 2']);
    assert.deepEqual(ids(buildGraph(items, linksOf, { focus: matti.id, depth: 2 })), ['Matti', 'Thesis', 'Write chapter 2']);
    // The focused item stays even when its type is filtered out.
    assert.deepEqual(ids(buildGraph(items, linksOf, { focus: matti.id, depth: 1, types: new Set(['task']) })), ['Matti', 'Write chapter 2']);
    const g = buildGraph(items, linksOf);
    assert.deepEqual([...neighbours(g, thesis.id)].sort(), [lit.id, task.id].sort());
  });

  it('lays out deterministically, with linked items closer than unlinked ones', () => {
    const g = buildGraph(items, linksOf, { orphans: true });
    const a = layoutGraph(g);
    const b = layoutGraph(g);
    assert.deepEqual([...a], [...b]);
    for (const p of a.values()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    const dist = (x: string, y: string) => Math.hypot(a.get(x)!.x - a.get(y)!.x, a.get(x)!.y - a.get(y)!.y);
    assert.ok(dist(lit.id, method.id) < dist(lonely.id, matti.id), 'linked pair is closer');
    const box = bounds(a.values());
    assert.ok(box.width > 0 && box.height > 0);
  });

  it('stays fast with a thousand items', () => {
    const many = Array.from({ length: 1000 }, (_, i) => make({ type: 'note', title: `Note ${i}` }));
    const manyLinks = new Map(many.map((item, i) => [item.id, i > 0 ? [link(item, many[Math.floor(i / 3)])] : []]));
    const g = buildGraph(many, (id) => manyLinks.get(id) ?? []);
    const started = performance.now();
    const layout = layoutGraph(g);
    const ms = performance.now() - started;
    assert.equal(layout.size, 1000);
    assert.ok(ms < 3000, `layout took ${Math.round(ms)} ms`);
  });
});
