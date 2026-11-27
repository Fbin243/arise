import type { PageMatch } from "./page-find";

export interface MatchRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const TEXT_STYLES = [
  "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "word-spacing",
  "text-transform", "text-indent", "text-align", "tab-size", "padding-top", "padding-right", "padding-bottom", "padding-left",
];

export function controlMatchRects(match: PageMatch): MatchRect[] {
  const control = match.control;
  if (!control) return [];
  const bounds = control.getBoundingClientRect();
  const style = getComputedStyle(control);
  const mirror = document.createElement("div");
  mirror.dataset["pageFindIgnore"] = "";
  mirror.setAttribute("aria-hidden", "true");
  for (const property of TEXT_STYLES) mirror.style.setProperty(property, style.getPropertyValue(property));
  Object.assign(mirror.style, {
    position: "fixed", visibility: "hidden", pointerEvents: "none", boxSizing: "border-box", margin: "0", border: "0",
    left: `${String(bounds.left + control.clientLeft)}px`, top: `${String(bounds.top + control.clientTop)}px`,
    width: `${String(control.clientWidth)}px`,
    whiteSpace: control instanceof HTMLTextAreaElement ? "pre-wrap" : "pre",
    overflowWrap: control instanceof HTMLTextAreaElement ? "break-word" : "normal",
  });
  const text = document.createTextNode(control.value);
  mirror.append(text);
  (control.closest("dialog[open]") ?? document.body).append(mirror);
  try {
    const range = document.createRange();
    range.setStart(text, match.start);
    range.setEnd(text, match.end);
    if (typeof range.getClientRects !== "function") return [];
    return [...range.getClientRects()].flatMap((rect) => {
      const left = Math.max(bounds.left + control.clientLeft, rect.left - control.scrollLeft);
      const top = Math.max(bounds.top + control.clientTop, rect.top - control.scrollTop);
      const right = Math.min(bounds.left + control.clientLeft + control.clientWidth, rect.right - control.scrollLeft);
      const bottom = Math.min(bounds.top + control.clientTop + control.clientHeight, rect.bottom - control.scrollTop);
      return right > left && bottom > top ? [{ left, top, width: right - left, height: bottom - top }] : [];
    });
  } finally {
    mirror.remove();
  }
}
