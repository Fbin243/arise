import type { PageMatch } from "./page-find";
import { controlMatchRects } from "./page-find-control";

function paint(container: DocumentFragment, match: PageMatch, active: boolean, origin: DOMRect): void {
  const rects = match.control ? controlMatchRects(match) : match.range?.getClientRects?.() ?? [];
  for (const rect of rects) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const view = document.defaultView;
    if (view && (rect.top + rect.height < 0 || rect.top > view.innerHeight || rect.left + rect.width < 0 || rect.left > view.innerWidth)) continue;
    const mark = document.createElement("span");
    mark.dataset["pageFindHighlight"] = active ? "current" : "match";
    Object.assign(mark.style, {
      left: `${String(rect.left - origin.left)}px`,
      top: `${String(rect.top - origin.top)}px`,
      width: `${String(rect.width)}px`,
      height: `${String(rect.height)}px`,
    });
    container.append(mark);
  }
}

export function overlayMatches(matches: PageMatch[], current: PageMatch | undefined): () => void {
  const container = document.createElement("div");
  container.dataset["pageFindOverlay"] = "";
  container.dataset["pageFindIgnore"] = "";
  container.setAttribute("aria-hidden", "true");
  const root = matches[0]?.element.closest("dialog[open]") ?? document.body;
  root.append(container);
  const draw = () => {
    const fragment = document.createDocumentFragment();
    const origin = container.getBoundingClientRect();
    const visible = new Map<HTMLElement, boolean>();
    for (const match of matches) {
      let shown = visible.get(match.element);
      if (shown === undefined) {
        const box = match.element.getBoundingClientRect();
        shown = box.height === 0 || (box.bottom >= 0 && box.top <= (view?.innerHeight ?? Infinity));
        visible.set(match.element, shown);
      }
      if (shown) paint(fragment, match, match === current, origin);
    }
    container.replaceChildren(fragment);
  };
  const view = document.defaultView;
  let frame = 0;
  const refresh = () => {
    if (!view) return;
    view.cancelAnimationFrame(frame);
    frame = view.requestAnimationFrame(draw);
  };
  draw();
  refresh();
  document.addEventListener("scroll", refresh, true);
  document.addEventListener("toggle", refresh, true);
  view?.addEventListener("resize", refresh);
  const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(refresh);
  observer?.observe(root);
  return () => {
    view?.cancelAnimationFrame(frame);
    document.removeEventListener("scroll", refresh, true);
    document.removeEventListener("toggle", refresh, true);
    view?.removeEventListener("resize", refresh);
    observer?.disconnect();
    container.remove();
  };
}
