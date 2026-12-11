import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { IconButton } from "./IconButton";

interface Size {
  width: number;
  height: number;
}

interface Edges {
  left: boolean;
  top: boolean;
}

const SIZE_KEY = "arise.chatSize";
const MIN = { width: 320, height: 240 };

function limits(): Size {
  const page = document.getElementById("main")?.parentElement?.getBoundingClientRect();
  const header = document.querySelector("[data-page-header]")?.getBoundingClientRect();
  return {
    width: window.innerWidth - Math.max(0, page?.left ?? 0),
    height: window.innerHeight - Math.max(0, header?.bottom ?? 0),
  };
}

function bounded(size: Size): Size {
  const max = limits();
  return {
    width: Math.round(Math.max(Math.min(MIN.width, max.width), Math.min(size.width, max.width))),
    height: Math.round(Math.max(Math.min(MIN.height, max.height), Math.min(size.height, max.height))),
  };
}

function loadSize(): Size {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(SIZE_KEY) ?? "null");
    if (typeof raw === "object" && raw !== null && "width" in raw && "height" in raw && typeof raw.width === "number" && typeof raw.height === "number") {
      return bounded({ width: raw.width, height: raw.height });
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
  return bounded({ width: 480, height: 640 });
}

function saveSize(size: Size) {
  try {
    window.localStorage.setItem(SIZE_KEY, JSON.stringify(size));
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
}

function useDockedSize() {
  const [size, setSize] = useState(loadSize);
  const [maximized, setMaximized] = useState(false);
  const drag = useRef<(Size & Edges & { id: number; x: number; y: number }) | null>(null);
  useEffect(() => saveSize(size), [size]);
  const resize = (next: Size) => {
    setMaximized(false);
    setSize(bounded(next));
  };
  const start = (edges: Edges) => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    drag.current = { ...size, ...edges, id: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const from = drag.current;
    if (from?.id !== event.pointerId) return;
    resize({
      width: from.left ? from.width + from.x - event.clientX : from.width,
      height: from.top ? from.height + from.y - event.clientY : from.height,
    });
  };
  const end = () => { drag.current = null; };
  const key = (axis: keyof Size) => (event: KeyboardEvent<HTMLElement>) => {
    const grow = axis === "width" ? "ArrowLeft" : "ArrowUp";
    const shrink = axis === "width" ? "ArrowRight" : "ArrowDown";
    if (event.key !== grow && event.key !== shrink) return;
    event.preventDefault();
    const amount = (event.shiftKey ? 64 : 16) * (event.key === grow ? 1 : -1);
    resize({ ...size, [axis]: size[axis] + amount });
  };
  return { size, maximized, setMaximized, start, move, end, key };
}

function Edge({ label, axis, size, onKeyDown, handlers, className }: {
  label: string; axis: keyof Size; size: Size; onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  handlers: { onPointerDown: (event: PointerEvent<HTMLElement>) => void; onPointerMove: (event: PointerEvent<HTMLElement>) => void; onPointerUp: () => void };
  className: string;
}) {
  return <div role="separator" aria-label={label} aria-orientation={axis === "width" ? "vertical" : "horizontal"} tabIndex={0}
    aria-valuemin={MIN[axis]} aria-valuenow={size[axis]} title="Drag to resize, or use arrow keys"
    className={`absolute z-2 touch-none hover:bg-accent/40 focus-visible:bg-accent/40 ${className}`}
    {...handlers} onPointerCancel={handlers.onPointerUp} onLostPointerCapture={handlers.onPointerUp} onKeyDown={onKeyDown} />;
}

export function ChatWindow({ open, children, title = "Arise", onClose }: { open: boolean; children: ReactNode; title?: string; onClose?: () => void }) {
  const { size, maximized, setMaximized, start, move, end, key } = useDockedSize();
  const handlers = (edges: Edges) => ({ onPointerDown: start(edges), onPointerMove: move, onPointerUp: end });
  return <section role="dialog" aria-modal="false" aria-label="Quest chat" hidden={!open}
    style={maximized ? limits() : size}
    onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented && onClose) { event.preventDefault(); onClose(); } }}
    className="fixed right-0 bottom-0 z-30 isolate flex max-h-dvh max-w-full flex-col overflow-hidden border-t border-l border-line bg-bg-2 text-fg shadow-2xl">
    <Edge label="Resize chat height" axis="height" size={size} onKeyDown={key("height")} handlers={handlers({ left: false, top: true })}
      className="inset-x-0 top-0 h-1.5 cursor-row-resize" />
    <Edge label="Resize chat width" axis="width" size={size} onKeyDown={key("width")} handlers={handlers({ left: true, top: false })}
      className="inset-y-0 left-0 w-1.5 cursor-col-resize" />
    <div aria-hidden="true" data-chat-resize-corner="" className="absolute top-0 left-0 z-3 size-3 cursor-nwse-resize touch-none"
      {...handlers({ left: true, top: true })} onPointerCancel={end} onLostPointerCapture={end} />
    <header className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-3" data-chat-window-header="">
      <strong className="min-w-0 flex-1 truncate text-sm">{title}</strong>
      <IconButton icon="maximize" label={maximized ? "Restore chat size" : "Maximize quest chat"} onClick={() => setMaximized(!maximized)} />
      {onClose && <IconButton icon="minus" label="Close Arise chat" onClick={onClose} />}
    </header>
    {children}
  </section>;
}
