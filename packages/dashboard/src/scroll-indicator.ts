const MIN_THUMB = 24;
const VISIBLE_MS = 900;
const INSET = 2;
const SIZE = 3;

export interface ScrollThumb {
  size: number;
  offset: number;
}

export type ScrollAxis = "x" | "y";

export function scrollThumb(position: number, extent: number, viewport: number): ScrollThumb | null {
  if (viewport <= 0 || extent <= viewport + 1) return null;
  const size = Math.min(viewport, Math.max(MIN_THUMB, (viewport * viewport) / extent));
  const travel = Math.max(0, Math.min(1, position / (extent - viewport)));
  return { size: Math.round(size), offset: Math.round((viewport - size) * travel) };
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

function viewportBox(doc: Document, node: Element): Box {
  if (node === doc.scrollingElement || node === doc.documentElement) {
    const view = doc.defaultView;
    return { top: 0, left: 0, width: view?.innerWidth ?? node.clientWidth, height: view?.innerHeight ?? node.clientHeight };
  }
  const rect = node.getBoundingClientRect();
  return { top: rect.top + node.clientTop, left: rect.left + node.clientLeft, width: node.clientWidth, height: node.clientHeight };
}

export function thumbPlacement(node: Element, box: Box, axis: ScrollAxis): { x: number; y: number; length: number } | null {
  if (axis === "y") {
    const thumb = scrollThumb(node.scrollTop, node.scrollHeight, box.height);
    if (thumb === null) return null;
    return { x: box.left + box.width - SIZE - INSET, y: box.top + thumb.offset, length: thumb.size };
  }
  const thumb = scrollThumb(node.scrollLeft, node.scrollWidth, box.width);
  if (thumb === null) return null;
  return { x: box.left + thumb.offset, y: box.top + box.height - SIZE - INSET, length: thumb.size };
}

function layerFor(doc: Document, node: Element): Element {
  return node.closest("dialog[open], [popover]") ?? doc.body;
}

function scrolledElement(doc: Document, target: EventTarget | null): Element | null {
  if (target === doc) return doc.scrollingElement;
  const ElementType = doc.defaultView?.Element;
  return ElementType !== undefined && target instanceof ElementType ? target : null;
}

function placeThumb(bar: HTMLElement, layer: Element, spot: { x: number; y: number; length: number } | null, axis: ScrollAxis): void {
  if (spot === null) {
    bar.dataset["overflow"] = "none";
    return;
  }
  if (bar.parentElement !== layer) layer.append(bar);
  delete bar.dataset["overflow"];
  bar.style.transform = "none";
  const origin = bar.getBoundingClientRect();
  bar.style[axis === "y" ? "height" : "width"] = `${String(spot.length)}px`;
  bar.style.transform = `translate(${String(spot.x - origin.left)}px, ${String(spot.y - origin.top)}px)`;
}

function createThumb(doc: Document, axis: ScrollAxis): HTMLElement {
  const bar = doc.createElement("div");
  bar.className = "scroll-indicator";
  bar.dataset["scrollIndicator"] = axis;
  bar.dataset["overflow"] = "none";
  bar.setAttribute("aria-hidden", "true");
  return bar;
}

export function installScrollIndicator(doc: Document): () => void {
  const view = doc.defaultView;
  if (view === null) return () => undefined;
  const bars = { y: createThumb(doc, "y"), x: createThumb(doc, "x") };
  let hide = 0;
  let frame = 0;
  let current: Element | null = null;
  const paint = () => {
    frame = 0;
    if (current === null || !current.isConnected) return;
    const box = viewportBox(doc, current);
    const layer = layerFor(doc, current);
    for (const axis of ["y", "x"] as const) placeThumb(bars[axis], layer, thumbPlacement(current, box, axis), axis);
  };
  const hideAll = () => {
    for (const bar of Object.values(bars)) delete bar.dataset["visible"];
  };
  const scrolled = (event: Event) => {
    const node = scrolledElement(doc, event.target);
    if (node === null) return;
    current = node;
    for (const bar of Object.values(bars)) bar.dataset["visible"] = "";
    view.clearTimeout(hide);
    hide = view.setTimeout(hideAll, VISIBLE_MS);
    if (frame === 0) frame = view.requestAnimationFrame(paint);
  };
  doc.addEventListener("scroll", scrolled, { capture: true, passive: true });
  return () => {
    doc.removeEventListener("scroll", scrolled, { capture: true });
    view.clearTimeout(hide);
    if (frame !== 0) view.cancelAnimationFrame(frame);
    for (const bar of Object.values(bars)) bar.remove();
  };
}
