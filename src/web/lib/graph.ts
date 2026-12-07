// The graph of how items connect: building it from items and links, and a
// small force-directed layout (no libraries). Pure and deterministic, so the
// same data always gives the same picture and it can be tested.
import type { Item, ItemType, Link } from '../../core/types.ts';

export interface GraphNode {
  id: string;
  item: Item;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  /** Link types between the two items, e.g. ['mention', 'parent']. */
  kinds: string[];
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphOptions {
  /** Only these types (default: all). */
  types?: ReadonlySet<ItemType>;
  /** Keep items without any link (default false). */
  orphans?: boolean;
  /** Only items within `depth` links of this one. */
  focus?: string | null;
  depth?: number;
}

/** Items and the links between them; one undirected edge per pair of items. */
export function buildGraph(items: Iterable<Item>, linksOf: (id: string) => Link[], options: GraphOptions = {}): Graph {
  const byId = new Map<string, Item>();
  for (const item of items) {
    if (item.deletedAt) continue;
    if (options.types && !options.types.has(item.type) && item.id !== options.focus) continue;
    byId.set(item.id, item);
  }
  const edges = new Map<string, GraphEdge>();
  for (const id of byId.keys()) {
    for (const link of linksOf(id)) {
      const target = link.targetId;
      if (!target || target === id || !byId.has(target)) continue;
      const [a, b] = id < target ? [id, target] : [target, id];
      const key = `${a} ${b}`;
      const edge = edges.get(key) ?? { source: a, target: b, kinds: [] };
      if (!edge.kinds.includes(link.type)) edge.kinds.push(link.type);
      edges.set(key, edge);
    }
  }
  const adjacency = new Map<string, Set<string>>();
  for (const e of edges.values()) {
    if (!adjacency.has(e.source)) adjacency.set(e.source, new Set());
    if (!adjacency.has(e.target)) adjacency.set(e.target, new Set());
    adjacency.get(e.source)!.add(e.target);
    adjacency.get(e.target)!.add(e.source);
  }

  let keep: Set<string>;
  if (options.focus && byId.has(options.focus)) {
    keep = new Set([options.focus]);
    let frontier = [options.focus];
    for (let level = 0; level < (options.depth ?? 2) && frontier.length; level++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const n of adjacency.get(id) ?? []) {
          if (!keep.has(n)) {
            keep.add(n);
            next.push(n);
          }
        }
      }
      frontier = next;
    }
  } else {
    keep = new Set([...byId.keys()].filter((id) => options.orphans || adjacency.has(id)));
  }

  const nodes = [...keep].map((id) => ({ id, item: byId.get(id)!, degree: 0 }));
  const index = new Map(nodes.map((n) => [n.id, n]));
  const kept = [...edges.values()].filter((e) => index.has(e.source) && index.has(e.target));
  for (const e of kept) {
    index.get(e.source)!.degree++;
    index.get(e.target)!.degree++;
  }
  nodes.sort((a, b) => b.degree - a.degree || (a.id < b.id ? -1 : 1));
  return { nodes, edges: kept };
}

export interface Point {
  x: number;
  y: number;
}

/** Items directly linked to this one. */
export function neighbours(graph: Graph, id: string): Set<string> {
  const out = new Set<string>();
  for (const e of graph.edges) {
    if (e.source === id) out.add(e.target);
    else if (e.target === id) out.add(e.source);
  }
  return out;
}

/**
 * Fruchterman–Reingold layout around (0, 0): linked items pull together,
 * all items push apart (only nearby ones, using a grid, so it stays fast for
 * a few thousand items), and a weak pull to the centre keeps separate
 * clusters on screen. Starts from a sunflower spiral with the best-connected
 * items in the middle, so the result is the same every time.
 */
export function layoutGraph(graph: Graph, options: { edgeLength?: number; iterations?: number } = {}): Map<string, Point> {
  const L = options.edgeLength ?? 60;
  const n = graph.nodes.length;
  const iterations = options.iterations ?? (n > 1500 ? 80 : n > 500 ? 150 : 300);
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const golden = Math.PI * (3 - Math.sqrt(5));
  graph.nodes.forEach((_node, i) => {
    const r = L * 0.9 * Math.sqrt(i + 0.5);
    xs[i] = r * Math.cos(i * golden);
    ys[i] = r * Math.sin(i * golden);
  });
  const at = new Map(graph.nodes.map((node, i) => [node.id, i]));
  const pairs = graph.edges.map((e) => [at.get(e.source)!, at.get(e.target)!] as const);
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  const cutoff = L * 4;
  const cutoff2 = cutoff * cutoff;

  for (let iter = 0; iter < iterations; iter++) {
    const temperature = L * 1.5 * (1 - iter / iterations) + 0.5;
    dx.fill(0);
    dy.fill(0);
    // Repulsion between nearby items (grid buckets of size `cutoff`).
    const grid = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const key = `${Math.floor(xs[i] / cutoff)},${Math.floor(ys[i] / cutoff)}`;
      const bucket = grid.get(key);
      if (bucket) bucket.push(i);
      else grid.set(key, [i]);
    }
    for (let i = 0; i < n; i++) {
      const gx = Math.floor(xs[i] / cutoff);
      const gy = Math.floor(ys[i] / cutoff);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (const j of grid.get(`${gx + ox},${gy + oy}`) ?? []) {
            if (j <= i) continue;
            let ddx = xs[i] - xs[j];
            let ddy = ys[i] - ys[j];
            let d2 = ddx * ddx + ddy * ddy;
            if (d2 > cutoff2) continue;
            if (d2 < 0.01) {
              // Same spot: nudge apart deterministically.
              ddx = ((i * 7919 + j) % 13) - 6 || 1;
              ddy = ((i * 104729 + j) % 11) - 5 || 1;
              d2 = ddx * ddx + ddy * ddy;
            }
            const d = Math.sqrt(d2);
            const force = (L * L) / d;
            const fx = (ddx / d) * force;
            const fy = (ddy / d) * force;
            dx[i] += fx;
            dy[i] += fy;
            dx[j] -= fx;
            dy[j] -= fy;
          }
        }
      }
    }
    // Attraction along links.
    for (const [a, b] of pairs) {
      const ddx = xs[a] - xs[b];
      const ddy = ys[a] - ys[b];
      const d = Math.sqrt(ddx * ddx + ddy * ddy) || 0.01;
      const force = (d * d) / L;
      const fx = (ddx / d) * force;
      const fy = (ddy / d) * force;
      dx[a] -= fx;
      dy[a] -= fy;
      dx[b] += fx;
      dy[b] += fy;
    }
    // Weak gravity, then move at most `temperature`.
    for (let i = 0; i < n; i++) {
      dx[i] -= xs[i] * 0.06;
      dy[i] -= ys[i] * 0.06;
      const len = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]);
      if (len > 0) {
        const step = Math.min(len, temperature);
        xs[i] += (dx[i] / len) * step;
        ys[i] += (dy[i] / len) * step;
      }
    }
  }
  return new Map(graph.nodes.map((node, i) => [node.id, { x: xs[i], y: ys[i] }]));
}

/** The smallest box around all points, with a margin. */
export function bounds(points: Iterable<Point>, margin = 40): { x: number; y: number; width: number; height: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  if (minX === Infinity) return { x: -100, y: -100, width: 200, height: 200 };
  return { x: minX - margin, y: minY - margin, width: maxX - minX + margin * 2, height: maxY - minY + margin * 2 };
}
