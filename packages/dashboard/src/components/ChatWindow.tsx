import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";

interface Size {
  width: number;
  height: number;
}

function bounded(size: Size): Size {
  return {
    width: Math.max(Math.min(320, window.innerWidth - 40), Math.min(size.width, window.innerWidth - 40)),
    height: Math.max(Math.min(240, window.innerHeight - 128), Math.min(size.height, window.innerHeight - 128)),
  };
}

export function ChatWindow({ open, children, title = "Arise", onClose }: { open: boolean; children: ReactNode; title?: string; onClose?: () => void }) {
  const root = useRef<HTMLElement>(null);
  const drag = useRef<(Size & { x: number; y: number }) | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [maximized, setMaximized] = useState(false);
  const start = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !root.current) return;
    const box = root.current.getBoundingClientRect();
    drag.current = { width: box.width, height: box.height, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const from = drag.current;
    if (!from) return;
    setMaximized(false);
    setSize(bounded({ width: from.width + from.x - event.clientX, height: from.height + from.y - event.clientY }));
  };
  const resize = (event: KeyboardEvent<HTMLButtonElement>) => {
    const box = root.current?.getBoundingClientRect();
    if (!box || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const amount = event.shiftKey ? 64 : 16;
    const width = box.width + (event.key === "ArrowLeft" ? amount : 0) - (event.key === "ArrowRight" ? amount : 0);
    const height = box.height + (event.key === "ArrowUp" ? amount : 0) - (event.key === "ArrowDown" ? amount : 0);
    setMaximized(false);
    setSize(bounded({ width, height }));
  };
  return <section ref={root} role="dialog" aria-modal="false" aria-label="Quest chat" hidden={!open}
    style={maximized ? { width: "calc(100vw - 2.5rem)", height: "calc(100dvh - 8rem)" } : size ?? undefined}
    className="fixed right-5 bottom-22 z-30 isolate flex h-[min(40rem,calc(100dvh-8rem))] max-h-[calc(100dvh-8rem)] w-[min(30rem,calc(100vw-2.5rem))] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-2xl border border-line bg-bg-2 text-fg shadow-2xl">
    <div className="absolute top-0 left-0 z-1">
      <button type="button" aria-label="Resize quest chat" title="Drag to resize, or use arrow keys"
        className="icon-action size-6 min-h-6 min-w-6 touch-none cursor-nwse-resize p-1 text-dim"
        onPointerDown={start} onPointerMove={move} onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }} onKeyDown={resize}>
        <Icon name="external" className="size-3 -rotate-90" />
      </button>
    </div>
    <header className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-7" data-chat-window-header="">
      <strong className="min-w-0 flex-1 truncate text-sm">{title}</strong>
      <IconButton icon="maximize" label={maximized ? "Restore chat size" : "Maximize quest chat"} onClick={() => setMaximized(!maximized)} />
      {onClose && <IconButton icon="minus" label="Close Arise chat" onClick={onClose} />}
    </header>
    {children}
  </section>;
}
