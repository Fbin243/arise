import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, RefObject } from "react";
import { iconButton } from "../../ui";
import { ActionLabel } from "../Icon";

interface Props {
  children: ReactNode;
  header?: ReactNode;
  viewer: ReactNode;
  explorer: ReactNode;
  onCloseViewer: () => void;
}

interface ResizeProps {
  root: RefObject<HTMLDivElement | null>;
  target: string;
  name: "file" | "explorer";
}

function bounds(root: HTMLElement, name: ResizeProps["name"]) {
  const vertical = getComputedStyle(root).flexDirection === "column";
  const panel = root.querySelector<HTMLElement>(`[data-workspace-${name}]`);
  const rect = panel?.getBoundingClientRect();
  const extent = vertical ? root.clientHeight : root.clientWidth;
  return { vertical, size: (vertical ? rect?.height : rect?.width) ?? 280, min: vertical ? 180 : 220, max: Math.max(220, extent * 0.65) };
}

export function resizeValue(value: number, min: number, max: number): number {
  return Math.round(Math.min(max, Math.max(min, value)));
}

function ResizeHandle({ root, target, name }: ResizeProps) {
  const drag = useRef<{ start: number; size: number } | null>(null);
  const [value, setValue] = useState(280);
  const [stacked, setStacked] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 1099px)");
    const sync = () => setStacked(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  const update = (next: number) => {
    const node = root.current;
    if (!node) return;
    const limits = bounds(node, name);
    const size = resizeValue(next, limits.min, limits.max);
    node.style.setProperty(`--${name}-${limits.vertical ? "height" : "width"}`, `${String(size)}px`);
    setValue(size);
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !root.current) return;
    const limits = bounds(root.current, name);
    drag.current = { start: limits.vertical ? event.clientY : event.clientX, size: limits.size };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !root.current) return;
    const limits = bounds(root.current, name);
    const position = limits.vertical ? event.clientY : event.clientX;
    const size = resizeValue(drag.current.size + drag.current.start - position, limits.min, limits.max);
    root.current.style.setProperty(`--${name}-${limits.vertical ? "height" : "width"}`, `${String(size)}px`);
    event.currentTarget.setAttribute("aria-valuenow", String(size));
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!root.current || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const limits = bounds(root.current, name);
    let next = limits.size + (event.key === "ArrowLeft" || event.key === "ArrowUp" ? 24 : -24);
    if (event.key === "Home") next = limits.min;
    if (event.key === "End") next = limits.max;
    update(next);
  };
  return <div role="separator" tabIndex={0} aria-label={`Resize ${name === "file" ? "file pane" : "file explorer"}`} aria-controls={target}
    aria-orientation={stacked ? "horizontal" : "vertical"} aria-valuenow={value} aria-valuemin={180} aria-valuemax={2000} className="workspace-resizer"
    onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }}
    onPointerCancel={() => { drag.current = null; }}
    onLostPointerCapture={() => { drag.current = null; }} onKeyDown={key} />;
}

export function WorkspaceLayout({ children, header, viewer, explorer, onCloseViewer }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  return <div ref={root} className="quest-workspace" style={{ "--file-width": "42%", "--explorer-width": "16rem", "--explorer-space": explorer ? "min(var(--explorer-width), 30%)" : "0px" } as CSSProperties}>
    <div data-workspace-quest="" role="region" aria-label="Quest content" tabIndex={0} className="workspace-quest">{header && <div className="workspace-quest-header">{header}</div>}<div className="workspace-quest-body">{children}</div></div>
    {viewer && <>
      <ResizeHandle root={root} target={`${id}-file`} name="file" />
      <section id={`${id}-file`} data-workspace-file="" aria-label="File pane" className="workspace-file">
        <div className="flex items-center justify-between border-b border-line px-2 py-1">
          <span className="text-xs text-muted">File preview</span>
          <button type="button" className={iconButton} onClick={onCloseViewer}><ActionLabel icon="close" label="Close file pane" /></button>
        </div>
        <div className="min-h-0 flex-1">{viewer}</div>
      </section>
    </>}
    {explorer && <>
      <ResizeHandle root={root} target={`${id}-explorer`} name="explorer" />
      <aside id={`${id}-explorer`} data-workspace-explorer="" aria-label="File explorer" className="workspace-explorer">{explorer}</aside>
    </>}
  </div>;
}
