import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { frameBatch } from "../frame-batch";
import { SIDEBAR_WIDTH } from "../settings";
import { updateSettings } from "../settings-store";

const previewProperty = "--sidebar-preview-width";
const step = 16;

function clamp(width: number): number {
  return Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, Math.round(width)));
}

function resizeByKey(key: string, width: number): number | undefined {
  switch (key) {
    case "ArrowLeft": return clamp(width - step);
    case "ArrowRight": return clamp(width + step);
    case "Home": return SIDEBAR_WIDTH.min;
    case "End": return SIDEBAR_WIDTH.max;
    default: return undefined;
  }
}

interface Drag {
  pointer: number;
  start: number;
  width: number;
}

function useDragPreview(shell: RefObject<HTMLDivElement | null>) {
  const [preview, setPreview] = useState<number | null>(null);
  const [frames] = useState(() => frameBatch<number>(([width]) => {
    if (width === undefined) return;
    shell.current?.style.setProperty(previewProperty, `${width}px`);
    setPreview(width);
  }, undefined, 1));
  useEffect(() => {
    const element = shell.current;
    return () => {
      frames.cancel();
      element?.style.removeProperty(previewProperty);
    };
  }, [shell, frames]);
  return {
    preview,
    move: frames.push,
    clear: () => {
      frames.cancel();
      shell.current?.style.removeProperty(previewProperty);
      setPreview(null);
    },
  };
}

export function SidebarResizeHandle({ shell, width }: { shell: RefObject<HTMLDivElement | null>; width: number }) {
  const drag = useRef<Drag | null>(null);
  const { preview, move, clear } = useDragPreview(shell);
  const save = (next: number) => {
    if (next !== width) updateSettings({ sidebarWidth: next });
  };
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current !== null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, start: event.clientX, width };
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (active?.pointer !== event.pointerId) return;
    drag.current = null;
    clear();
    if (event.type === "pointerup" && event.currentTarget.offsetWidth > 0) {
      save(clamp(active.width + event.clientX - active.start));
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (drag.current !== null || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = resizeByKey(event.key, width);
    if (next === undefined) return;
    event.preventDefault();
    save(next);
  };
  const displayedWidth = preview ?? width;
  return (
    <div
      role="separator"
      aria-label="Resize sidebar"
      aria-controls="dashboard-sidebar"
      aria-orientation="vertical"
      aria-valuemin={SIDEBAR_WIDTH.min}
      aria-valuemax={SIDEBAR_WIDTH.max}
      aria-valuenow={displayedWidth}
      aria-valuetext={`${displayedWidth} pixels`}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={start}
      onPointerMove={(event) => {
        const active = drag.current;
        if (active?.pointer === event.pointerId) move(clamp(active.width + event.clientX - active.start));
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      className="absolute inset-y-0 -right-px z-1 w-[10px] cursor-col-resize touch-none select-none border-r-2 border-transparent outline-none hover:border-accent focus-visible:border-accent active:border-accent max-md:hidden"
    />
  );
}
