import type { PageMatch } from "./page-find";
import { overlayMatches } from "./page-find-overlay";

function highlightsAvailable(): boolean {
  return typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";
}

export function highlightMatches(matches: PageMatch[], current: PageMatch | undefined): () => void {
  const painted = highlightsAvailable() ? matches.filter((match) => match.control) : matches;
  const release = painted.length > 0 ? overlayMatches(painted, current) : undefined;
  if (highlightsAvailable()) {
    CSS.highlights.set("page-find", new Highlight(...matches.flatMap((match) => match.range ? [match.range] : [])));
    CSS.highlights.set("page-find-current", new Highlight(...(current?.range ? [current.range] : [])));
  }
  const target = current?.target ?? current?.element;
  target?.setAttribute("data-page-find-current", "");
  return () => {
    release?.();
    if (highlightsAvailable()) {
      CSS.highlights.delete("page-find");
      CSS.highlights.delete("page-find-current");
    }
    target?.removeAttribute("data-page-find-current");
  };
}

function revealControl(control: HTMLInputElement | HTMLTextAreaElement, match: PageMatch): void {
  if (control instanceof HTMLTextAreaElement || ["text", "url", "tel", "search"].includes(control.type)) {
    control.setSelectionRange(match.start, match.end);
  }
  if (!(control instanceof HTMLTextAreaElement)) return;
  const before = control.value.slice(0, match.start);
  const lineHeight = Number.parseFloat(getComputedStyle(control).lineHeight) || 20;
  control.scrollTop = Math.max(0, (before.split("\n").length - 1) * lineHeight - control.clientHeight / 2);
}

export function revealPageMatch(match: PageMatch): () => void {
  const clipped: HTMLElement[] = [];
  let element: HTMLElement | null = match.range?.startContainer.parentElement ?? match.element;
  while (element) {
    if (element.tagName === "DETAILS") element.setAttribute("open", "");
    if (element.classList.contains("truncate") || [...element.classList].some((name) => name.startsWith("line-clamp-"))) {
      element.setAttribute("data-page-find-expanded", "");
      clipped.push(element);
    }
    element = element.parentElement;
  }
  if (match.control) revealControl(match.control, match);
  (match.target ?? match.element).scrollIntoView({ block: "center", inline: "nearest" });
  return () => { for (const node of clipped) node.removeAttribute("data-page-find-expanded"); };
}
