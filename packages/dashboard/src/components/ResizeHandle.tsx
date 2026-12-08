import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

export interface ResizeLimits {
  size: number;
  min: number;
  max: number;
  vertical: boolean;
}

interface Props {
  label: string;
  controls: string;
  grow: 1 | -1;
  limits: () => ResizeLimits | null;
  apply: (size: number, vertical: boolean) => void;
  onCommit?: (size: number) => void;
  className?: string;
}

const STEP = 24;
const KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];

export function resizeValue(value: number, min: number, max: number): number {
  return Math.round(Math.min(Math.max(min, max), Math.max(min, value)));
}

function keyTarget(key: string, limits: ResizeLimits, grow: 1 | -1): number {
  if (key === "Home") return limits.min;
  if (key === "End") return limits.max;
  const forward = key === "ArrowRight" || key === "ArrowDown";
  return limits.size + (forward ? STEP : -STEP) * grow;
}

export function ResizeHandle({ label, controls, grow, limits, apply, onCommit, className = "resize-handle" }: Props) {
  const drag = useRef<{ start: number; size: number; last: number } | null>(null);
  const [aria, setAria] = useState({ now: 0, min: 0, max: 0, vertical: false });
  const set = (next: number) => {
    const current = limits();
    if (!current) return null;
    const size = resizeValue(next, current.min, current.max);
    apply(size, current.vertical);
    return { size, current };
  };
  const settle = (size: number, current: ResizeLimits) => {
    setAria({ now: size, min: Math.round(current.min), max: Math.round(Math.max(current.min, current.max)), vertical: current.vertical });
    onCommit?.(size);
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    const current = limits();
    if (event.button !== 0 || !current) return;
    const start = current.vertical ? event.clientY : event.clientX;
    drag.current = { start, size: current.size, last: current.size };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    const vertical = limits()?.vertical ?? false;
    const position = vertical ? event.clientY : event.clientX;
    const result = set(state.size + (position - state.start) * grow);
    if (!result) return;
    state.last = result.size;
    event.currentTarget.setAttribute("aria-valuenow", String(result.size));
  };
  const end = () => {
    const state = drag.current;
    drag.current = null;
    const current = limits();
    if (state && current) settle(state.last, current);
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = limits();
    if (!current || !KEYS.includes(event.key)) return;
    event.preventDefault();
    const result = set(keyTarget(event.key, current, grow));
    if (result) settle(result.size, result.current);
  };
  return <div role="separator" tabIndex={0} aria-label={label} aria-controls={controls}
    aria-orientation={aria.vertical ? "horizontal" : "vertical"} aria-valuenow={aria.now} aria-valuemin={aria.min} aria-valuemax={aria.max} className={className}
    onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onKeyDown={key} />;
}
