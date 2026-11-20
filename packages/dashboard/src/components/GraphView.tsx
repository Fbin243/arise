import { type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type DagEdge, type DagLayout, type DagNode, NODE_H, NODE_W } from "../dag";
import { fitView, pathOf, revealView, ZOOM_STEP, zoomAt, type View } from "../zoom";
import { button } from "../ui";
import { edgeColor, edgeDash } from "../graph-style";

const KINDS: DagEdge["kind"][] = ["needs", "fail", "changes", "timeout"];

interface Props {
  layout: DagLayout;
  label: string;
  render: (node: DagNode) => ReactNode;
}

function nodeOf(target: EventTarget): string | null {
  return target instanceof Element ? (target.closest("[data-node]")?.getAttribute("data-node") ?? null) : null;
}

const DRAG_SLOP = 4;

interface Drag {
  id: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
}

export function GraphView({ layout, label, render }: Props) {
  const box = useRef<HTMLElement>(null);
  const drag = useRef<Drag | null>(null);
  const moved = useRef(false);
  const [view, setView] = useState<View>({ k: 1, x: 0, y: 0 });
  const [hot, setHot] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const height = Math.min(Math.max(layout.height + 32, 240), 900);

  const fitToBox = useCallback(() => {
    const el = box.current;
    if (el === null) return;
    setView(fitView(layout.width, layout.height, el.clientWidth, el.clientHeight));
  }, [layout]);

  useEffect(() => {
    fitToBox();
    const el = box.current;
    if (el === null) return;
    const watch = new ResizeObserver(fitToBox);
    watch.observe(el);
    return () => watch.disconnect();
  }, [fitToBox]);

  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.01);
      setView((v) => zoomAt(v, factor, e.clientX - rect.left, e.clientY - rect.top));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const reveal = useCallback((n: DagNode) => {
    const el = box.current;
    if (el === null) return;
    setView((v) => revealView(v, { x: n.x, y: n.y, w: NODE_W, h: NODE_H }, el.clientWidth, el.clientHeight));
  }, []);

  const nodes = layout.nodes;
  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    const focus = (e: Event) => {
      const n = nodes.find((x) => x.id === nodeOf(e.target ?? el));
      if (n !== undefined) reveal(n);
    };
    const pick = (e: Event) => {
      const id = nodeOf(e.target ?? el);
      if (id !== null) {
        setHot((h) => (h === id ? null : id));
        return;
      }
      setHot(null);
    };
    const swallow = (e: MouseEvent) => {
      if (!moved.current || e.detail === 0) return;
      moved.current = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    };
    el.addEventListener("focusin", focus);
    el.addEventListener("click", swallow, true);
    el.addEventListener("click", pick);
    return () => {
      el.removeEventListener("focusin", focus);
      el.removeEventListener("click", swallow, true);
      el.removeEventListener("click", pick);
    };
  }, [nodes, reveal]);

  const zoomBy = (factor: number) => {
    const el = box.current;
    if (el === null) return;
    setView((v) => zoomAt(v, factor, el.clientWidth / 2, el.clientHeight / 2));
  };

  const onDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest("a"))) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY };
    moved.current = false;
  };

  const onMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (d === null || d.id !== e.pointerId) return;
    if (!moved.current) {
      if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) < DRAG_SLOP) return;
      moved.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      window.getSelection()?.removeAllRanges();
      setPanning(true);
    }
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    drag.current = { ...d, x: e.clientX, y: e.clientY };
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  };

  const onUp = (e: PointerEvent<HTMLElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setPanning(false);
  };

  const linked = (e: DagEdge) => hot === null || e.from === hot || e.to === hot;

  return (
    <section aria-label={label} className="relative border border-line bg-bg" style={{ height }}>
      <div
        ref={box as React.RefObject<HTMLDivElement>}
        role="presentation"
        className={`absolute inset-0 touch-pan-y overflow-hidden select-none ${panning ? "cursor-grabbing" : "cursor-grab"}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{ width: layout.width, height: layout.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
        >
          <svg
            aria-hidden="true"
            width={layout.width}
            height={layout.height}
            className="pointer-events-none absolute inset-0 overflow-visible"
          >
            <defs>
              {KINDS.map((k) => (
                <marker key={k} id={`arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto">
                  <path d="M0 0 L10 5 L0 10 z" fill={edgeColor[k]} />
                </marker>
              ))}
            </defs>
            {layout.edges.map((e) => (
              <path
                key={e.id}
                d={pathOf(e.points)}
                fill="none"
                stroke={edgeColor[e.kind]}
                strokeWidth={linked(e) && hot !== null ? 2.5 : 1.5}
                strokeDasharray={edgeDash[e.kind]}
                opacity={linked(e) ? 1 : 0.15}
                markerEnd={`url(#arrow-${e.kind})`}
              />
            ))}
          </svg>
          {layout.nodes.map((n) => (
            <div key={n.id} data-node={n.id} className="absolute" style={{ left: n.x, top: n.y, width: NODE_W, height: NODE_H }}>
              {render(n)}
            </div>
          ))}
        </div>
      </div>
      <div className="absolute top-2 right-2 flex items-center gap-1 border border-edge bg-panel p-1">
        <button type="button" aria-label="Zoom out" className={button} onClick={() => zoomBy(1 / ZOOM_STEP)}>
          −
        </button>
        <output aria-label="Zoom level" className="min-w-12 text-center font-mono text-xs">
          {Math.round(view.k * 100)}%
        </output>
        <button type="button" aria-label="Zoom in" className={button} onClick={() => zoomBy(ZOOM_STEP)}>
          +
        </button>
        <button type="button" className={button} onClick={fitToBox}>
          Fit
        </button>
        <button
          type="button"
          className={button}
          onClick={() => setView((v) => zoomAt(v, 1 / v.k, (box.current?.clientWidth ?? 0) / 2, (box.current?.clientHeight ?? 0) / 2))}
        >
          100%
        </button>
      </div>
    </section>
  );
}
