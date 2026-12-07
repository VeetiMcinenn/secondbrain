// The graph view: items as dots, links as lines. Hover an item to see its
// neighbours, click to open it, Shift+click (or "Graph" on an item page) to
// show only its neighbourhood. Wheel zooms, dragging the background pans.
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ITEM_TYPES, type ItemType } from '../../core/types.ts';
import { useI18n } from '../app/i18n.ts';
import { isPlainKey, useKeydown } from '../app/keys.ts';
import { itemPath, navigate, type Route } from '../app/router.ts';
import { useStore } from '../app/store.ts';
import { Icon } from '../components/Icon.tsx';
import { EmptyState } from '../components/ui.tsx';
import { itemLabel } from '../lib/format.ts';
import { bounds, buildGraph, layoutGraph } from '../lib/graph.ts';

type Box = { x: number; y: number; width: number; height: number };

function fit(box: Box, aspect: number): Box {
  // Grow the box so it has the screen's aspect ratio, centred.
  if (box.width / box.height > aspect) {
    const height = box.width / aspect;
    return { ...box, y: box.y - (height - box.height) / 2, height };
  }
  const width = box.height * aspect;
  return { ...box, x: box.x - (width - box.width) / 2, width };
}

export function GraphView({ route }: { route: Route }) {
  const s = useStore();
  const { t, typeName, lang } = useI18n();
  const focus = route.params.get('focus');
  const depth = Math.max(1, Math.min(3, Number(route.params.get('depth')) || 2));
  const [hidden, setHidden] = useState<Set<ItemType>>(new Set());
  const [orphans, setOrphans] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const drag = useRef<{ x: number; y: number; box: Box; moved: boolean } | null>(null);

  const types = useMemo(() => new Set(ITEM_TYPES.filter((type) => !hidden.has(type))), [hidden]);
  const graph = useMemo(
    () => buildGraph(s.items.values(), (id) => s.linksOf(id), { types, orphans, focus, depth }),
    [s.version, types, orphans, focus, depth],
  );
  // Lay out again only when the shape changes, not on every edit.
  const shape = `${graph.nodes.map((n) => n.id).join(',')}|${graph.edges.map((e) => `${e.source}-${e.target}`).join(',')}`;
  const positions = useMemo(() => layoutGraph(graph), [shape]);
  const [box, setBox] = useState<Box>(() => fit(bounds(positions.values()), 4 / 3));

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setSize({ width: r.width, height: r.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fitAll = () => setBox(fit(bounds(positions.values()), size.width / size.height));
  useEffect(fitAll, [positions, size.width, size.height]);

  const adjacency = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const e of graph.edges) {
      if (!map.has(e.source)) map.set(e.source, new Set());
      if (!map.has(e.target)) map.set(e.target, new Set());
      map.get(e.source)!.add(e.target);
      map.get(e.target)!.add(e.source);
    }
    return map;
  }, [graph]);

  const lit = hover ?? focus;
  const near = lit ? new Set([lit, ...(adjacency.get(lit) ?? [])]) : null;
  const unit = box.width / size.width; // user units per screen pixel
  const showAllLabels = unit < 0.9 || graph.nodes.length <= 25;
  const focusItem = focus ? s.get(focus) : undefined;

  const goFocus = (id: string | null, d = depth) => navigate(id ? `/graph?focus=${encodeURIComponent(id)}&depth=${d}` : '/graph', true);

  useKeydown((e) => {
    if (!isPlainKey(e)) return;
    if (e.key === 'Escape' && focus) {
      e.preventDefault();
      goFocus(null);
    } else if (e.key === 'f') {
      e.preventDefault();
      fitAll();
    }
  });

  const onWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    const r = svg.current!.getBoundingClientRect();
    const factor = Math.exp(e.deltaY * 0.0015);
    const px = box.x + ((e.clientX - r.left) / r.width) * box.width;
    const py = box.y + ((e.clientY - r.top) / r.height) * box.height;
    const width = Math.max(80, Math.min(20000, box.width * factor));
    const height = width * (box.height / box.width);
    setBox({ x: px - ((px - box.x) / box.width) * width, y: py - ((py - box.y) / box.height) * height, width, height });
  };
  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('.gnode')) return;
    drag.current = { x: e.clientX, y: e.clientY, box, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const r = svg.current!.getBoundingClientRect();
    const mx = ((e.clientX - d.x) / r.width) * d.box.width;
    const my = ((e.clientY - d.y) / r.height) * d.box.height;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
    setBox({ ...d.box, x: d.box.x - mx, y: d.box.y - my });
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const counts = new Map<ItemType, number>();
  for (const node of graph.nodes) counts.set(node.item.type, (counts.get(node.item.type) ?? 0) + 1);

  return (
    <div className="view wide graph-view">
      <header className="view-header">
        <h1>{t('nav.graph')}</h1>
        <span className="subtitle">{t('graph.count', { nodes: graph.nodes.length, edges: graph.edges.length })}</span>
        <span className="spacer" />
        <button className="button ghost small" onClick={fitAll} title="F">
          {t('graph.fit')}
        </button>
      </header>

      <div className="graph-controls">
        {focusItem ? (
          <div className="graph-focus">
            <span>
              {t('graph.around')} <a href={`#${itemPath(focusItem.id)}`}>{itemLabel(focusItem, lang)}</a>
            </span>
            <div className="segmented small" role="group" aria-label={t('graph.depth')}>
              {[1, 2, 3].map((d) => (
                <button key={d} className={depth === d ? 'active' : ''} onClick={() => goFocus(focus, d)}>
                  {d === 1 ? t('graph.step1') : t('graph.steps', { n: d })}
                </button>
              ))}
            </div>
            <button className="button ghost small" onClick={() => goFocus(null)} title="Esc">
              {t('graph.showAll')}
            </button>
          </div>
        ) : (
          <label className="graph-toggle">
            <input type="checkbox" checked={orphans} onChange={(e) => setOrphans(e.target.checked)} /> {t('graph.orphans')}
          </label>
        )}
        <div className="filter-row">
          {ITEM_TYPES.map((type) => (
            <button
              key={type}
              className={`filter-chip legend${hidden.has(type) ? '' : ' active'}`}
              aria-pressed={!hidden.has(type)}
              onClick={() => {
                const next = new Set(hidden);
                if (next.has(type)) next.delete(type);
                else next.add(type);
                setHidden(next);
              }}
            >
              <span className={`legend-dot type-${type}`} aria-hidden="true" />
              {typeName(type, true)}
              {counts.get(type) ? <span className="muted"> {counts.get(type)}</span> : null}
            </button>
          ))}
        </div>
      </div>

      {graph.nodes.length === 0 ? (
        <EmptyState icon="graph">{t('graph.empty')}</EmptyState>
      ) : (
        <svg
          ref={svg}
          className="graph"
          viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
          onWheel={onWheel}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          role="img"
          aria-label={t('graph.count', { nodes: graph.nodes.length, edges: graph.edges.length })}
        >
          <g className="gedges">
            {graph.edges.map((e) => {
              const a = positions.get(e.source)!;
              const b = positions.get(e.target)!;
              const on = near && near.has(e.source) && near.has(e.target) && (e.source === lit || e.target === lit);
              return (
                <line
                  key={`${e.source}-${e.target}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  className={`gedge${on ? ' on' : ''}${near && !on ? ' dim' : ''}${e.kinds.includes('parent') ? ' parent' : ''}`}
                  strokeWidth={unit * (on ? 1.8 : 1.1)}
                />
              );
            })}
          </g>
          <g className="gnodes">
            {graph.nodes.map((node) => {
              const p = positions.get(node.id)!;
              const r = (4 + Math.sqrt(node.degree) * 2.2) * Math.max(unit, 0.6);
              const isNear = !near || near.has(node.id);
              const label = showAllLabels || node.degree >= 4 || node.id === lit || (near?.has(node.id) ?? false);
              return (
                <g
                  key={node.id}
                  className={`gnode type-${node.item.type}${isNear ? '' : ' dim'}${node.id === lit ? ' lit' : ''}`}
                  transform={`translate(${p.x} ${p.y})`}
                  tabIndex={0}
                  role="link"
                  aria-label={itemLabel(node.item, lang)}
                  onPointerEnter={() => setHover(node.id)}
                  onPointerLeave={() => setHover((h) => (h === node.id ? null : h))}
                  onFocus={() => setHover(node.id)}
                  onBlur={() => setHover(null)}
                  onClick={(e) => (e.shiftKey ? goFocus(node.id) : navigate(itemPath(node.id)))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') navigate(itemPath(node.id));
                  }}
                >
                  <circle r={r} />
                  {label && (
                    <text y={r + unit * 13} fontSize={unit * 12} strokeWidth={unit * 3}>
                      {itemLabel(node.item, lang).slice(0, 40)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      )}
      <p className="muted small graph-help">
        <Icon name="graph" size={13} /> {t('graph.help')}
      </p>
    </div>
  );
}
