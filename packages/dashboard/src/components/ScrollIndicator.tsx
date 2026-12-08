import { useEffect, useRef, type RefObject } from "react";

const MIN_THUMB = 24;
const VISIBLE_MS = 900;

export interface ScrollThumb {
  size: number;
  offset: number;
}

export function scrollThumb(position: number, extent: number, viewport: number): ScrollThumb | null {
  if (viewport <= 0 || extent <= viewport + 1) return null;
  const size = Math.min(viewport, Math.max(MIN_THUMB, (viewport * viewport) / extent));
  const travel = Math.max(0, Math.min(1, position / (extent - viewport)));
  return { size: Math.round(size), offset: Math.round((viewport - size) * travel) };
}

function paint(node: HTMLElement, bar: HTMLElement) {
  const thumb = scrollThumb(node.scrollTop, node.scrollHeight, node.clientHeight);
  if (thumb === null) {
    bar.dataset["overflow"] = "none";
    return;
  }
  delete bar.dataset["overflow"];
  bar.style.height = `${String(thumb.size)}px`;
  bar.style.transform = `translateY(${String(node.offsetTop + thumb.offset)}px)`;
}

export function ScrollIndicator({ target, enabled = true }: { target: RefObject<HTMLElement | null>; enabled?: boolean }) {
  const thumb = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = target.current;
    const bar = thumb.current;
    if (!enabled || !node || !bar) return;
    let hide: number | undefined;
    const schedule = () => paint(node, bar);
    const scrolled = () => {
      bar.dataset["visible"] = "";
      window.clearTimeout(hide);
      hide = window.setTimeout(() => { delete bar.dataset["visible"]; }, VISIBLE_MS);
      schedule();
    };
    paint(node, bar);
    node.addEventListener("scroll", scrolled, { passive: true });
    const observer = typeof window.ResizeObserver === "undefined" ? null : new window.ResizeObserver(schedule);
    observer?.observe(node);
    if (node.firstElementChild) observer?.observe(node.firstElementChild);
    return () => {
      node.removeEventListener("scroll", scrolled);
      observer?.disconnect();
      window.clearTimeout(hide);
    };
  }, [target, enabled]);
  return <div ref={thumb} aria-hidden="true" data-scroll-indicator="" className="scroll-indicator" />;
}
