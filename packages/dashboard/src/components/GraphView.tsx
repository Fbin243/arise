import { ActionLabel } from "./Icon";
import {
  type Dispatch,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { type DagEdge, type DagLayout, type DagNode, NODE_H, NODE_W } from "../dag";
import { fitView, pathOf, revealView, ZOOM_STEP, zoomAt, type View } from "../zoom";
import { button } from "../ui";
import { edgeColor, edgeDash } from "../graph-style";
import { useFrameState } from "../use-frame-state";

const KINDS: DagEdge["kind"][] = ["needs", "fail", "revise", "timeout"];

interface Props {
  layout: DagLayout;
  label: string;
  render: (node: DagNode) => ReactNode;
  toolbarAction?: ReactNode;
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

type SetView = Dispatch<SetStateAction<View>>;

function useFit(box: RefObject<HTMLElement | null>, layout: DagLayout, setView: SetView): () => void {
  const fitToBox = useCallback(() => {
    const el = box.current;
    if (el === null) return;
    setView(fitView({ width: layout.width, height: layout.height }, { w: el.clientWidth, h: el.clientHeight }));
  }, [box, layout, setView]);
  useEffect(() => {
    fitToBox();
    const el = box.current;
    if (el === null) return;
    const watch = new ResizeObserver(fitToBox);
    watch.observe(el);
    return () => watch.disconnect();
  }, [box, fitToBox]);
  return fitToBox;
}

function useWheelZoom(box: RefObject<HTMLElement | null>, setView: SetView): void {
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
  }, [box, setView]);
}

interface Interaction {
  box: RefObject<HTMLElement | null>;
  moved: RefObject<boolean>;
  nodes: DagNode[];
  setView: SetView;
  setHot: Dispatch<SetStateAction<string | null>>;
}

function useNodeInteraction({ box, moved, nodes, setView, setHot }: Interaction): void {
  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    const focus = (e: Event) => {
      const n = nodes.find((x) => x.id === nodeOf(e.target ?? el));
      if (n === undefined) return;
      setView((v) => revealView(v, { x: n.x, y: n.y, w: NODE_W, h: NODE_H }, { w: el.clientWidth, h: el.clientHeight }));
    };
    const pick = (e: Event) => {
      const target = e.target ?? el;
      if (target instanceof Element && target.closest("[data-graph-node-action]") !== null) return;
      const id = nodeOf(target);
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
  }, [box, moved, nodes, setView, setHot]);
}

const CanvasContent = memo(function CanvasContent({ layout, hot, render }: { layout: DagLayout; hot: string | null; render: Props["render"] }) {
  const linked = (e: DagEdge) => hot === null || e.from === hot || e.to === hot;
  return (
    <>
      <svg aria-hidden="true" width={layout.width} height={layout.height} className="pointer-events-none absolute inset-0 overflow-visible">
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
    </>
  );
});

function Canvas({ layout, view, hot, render }: { layout: DagLayout; view: View; hot: string | null; render: Props["render"] }) {
  return <div className="absolute top-0 left-0 origin-top-left"
    style={{ width: layout.width, height: layout.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
    <CanvasContent layout={layout} hot={hot} render={render} />
  </div>;
}

function ZoomControls({
  percent,
  onZoom,
  onFit,
  onActual,
  action,
}: {
  percent: number;
  onZoom: (factor: number) => void;
  onFit: () => void;
  onActual: () => void;
  action?: ReactNode;
}) {
  return (
    <div className="absolute top-2 right-2 flex items-center gap-1 border border-edge bg-panel p-1">
      <button type="button" aria-label="Zoom out" className={button} onClick={() => onZoom(1 / ZOOM_STEP)}>
        <ActionLabel icon="zoomOut" label="Zoom out" />
      </button>
      <output aria-label="Zoom level" className="min-w-12 text-center font-mono text-xs">
        {percent}%
      </output>
      <button type="button" aria-label="Zoom in" className={button} onClick={() => onZoom(ZOOM_STEP)}>
        <ActionLabel icon="zoomIn" label="Zoom in" />
      </button>
      <button type="button" className={button} onClick={onFit}>
        <ActionLabel icon="maximize" label="Fit" />
      </button>
      <button type="button" className={button} onClick={onActual}>
        <ActionLabel icon="reset" label="100%" />
      </button>
      {action}
    </div>
  );
}

export function GraphView({ layout, label, render, toolbarAction }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const moved = useRef(false);
  const [view, setView] = useFrameState<View>({ k: 1, x: 0, y: 0 });
  const [hot, setHot] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const height = Math.min(Math.max(layout.height + 32, 240), 900);
  const fitToBox = useFit(box, layout, setView);
  useWheelZoom(box, setView);
  useNodeInteraction({ box, moved, nodes: layout.nodes, setView, setHot });

  const center = () => ({ x: (box.current?.clientWidth ?? 0) / 2, y: (box.current?.clientHeight ?? 0) / 2 });
  const zoomBy = (factor: number) => {
    const c = center();
    setView((v) => zoomAt(v, factor, c.x, c.y));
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

  return (
    <section aria-label={label} className="relative border border-line bg-bg" style={{ height }}>
      <div
        ref={box}
        role="presentation"
        className={`absolute inset-0 touch-pan-y overflow-hidden select-none ${panning ? "cursor-grabbing" : "cursor-grab"}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <Canvas layout={layout} view={view} hot={hot} render={render} />
      </div>
      <ZoomControls
        percent={Math.round(view.k * 100)}
        onZoom={zoomBy}
        onFit={fitToBox}
        action={toolbarAction}
        onActual={() => {
          const c = center();
          setView((v) => zoomAt(v, 1 / v.k, c.x, c.y));
        }}
      />
    </section>
  );
}
