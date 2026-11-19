import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { fitZoom, percent, stepZoom } from "../zoom";
import { ghostButton } from "../ui";

interface Props {
  width: number;
  height: number;
  label: string;
  children: ReactNode;
}

interface Drag {
  x: number;
  y: number;
  left: number;
  top: number;
}

const tool = `${ghostButton} min-w-9 justify-center px-2`;

export function Zoomable({ width, height, label, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [zoom, setZoom] = useState(1);
  const [grabbing, setGrabbing] = useState(false);

  const fit = useCallback(() => {
    const el = box.current;
    if (el) setZoom(fitZoom(el.clientWidth, width));
  }, [width]);

  useEffect(() => {
    fit();
  }, [fit]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      setZoom((z) => stepZoom(z, ev.deltaY < 0 ? 1 : -1));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (ev: PointerEvent<HTMLDivElement>) => {
    const el = box.current;
    if (!el || ev.button !== 0 || (ev.target instanceof Element && ev.target.closest("button, a"))) return;
    drag.current = { x: ev.clientX, y: ev.clientY, left: el.scrollLeft, top: el.scrollTop };
    el.setPointerCapture(ev.pointerId);
    setGrabbing(true);
  };

  const onPointerMove = (ev: PointerEvent<HTMLDivElement>) => {
    const el = box.current;
    const d = drag.current;
    if (!el || !d) return;
    el.scrollLeft = d.left - (ev.clientX - d.x);
    el.scrollTop = d.top - (ev.clientY - d.y);
  };

  const onPointerUp = () => {
    drag.current = null;
    setGrabbing(false);
  };

  return (
    <div className="shrink-0 border border-line bg-bg">
      <div className="flex items-center justify-end gap-1.5 border-b border-line px-2 py-1.5">
        <span className="mr-auto font-mono text-2xs text-muted">Ctrl/⌘ + scroll to zoom · drag to pan</span>
        <button type="button" className={tool} aria-label="Zoom out" onClick={() => setZoom((z) => stepZoom(z, -1))}>
          −
        </button>
        <output className="min-w-12 text-center font-mono text-xs text-muted" aria-label="Zoom level">
          {percent(zoom)}
        </output>
        <button type="button" className={tool} aria-label="Zoom in" onClick={() => setZoom((z) => stepZoom(z, 1))}>
          +
        </button>
        <button type="button" className={tool} aria-label="Fit to width" onClick={fit}>
          Fit
        </button>
        <button type="button" className={tool} aria-label="Actual size" onClick={() => setZoom(1)}>
          100%
        </button>
      </div>
      <section
        ref={box}
        aria-label={label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={`max-h-[70vh] touch-pan-x touch-pan-y overflow-auto ${grabbing ? "cursor-grabbing" : "cursor-grab"}`}
      >
        <div style={{ width: width * zoom, height: height * zoom, minWidth: "100%" }}>
          <div style={{ width, height, transform: `scale(${zoom})`, transformOrigin: "0 0" }}>{children}</div>
        </div>
      </section>
    </div>
  );
}
