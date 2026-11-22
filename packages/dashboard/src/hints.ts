import { scopeOf } from "./list-nav";
const ALPHABET = "asdfghjklqwertyuiopzxcvbnm";
const SELECTOR = "button, a[href], input, select, textarea, summary, [role='button'], [role='tab'], [tabindex='0'], [data-nav-item]";

export function hintLabels(count: number, alphabet: string = ALPHABET): string[] {
  if (count <= 0) return [];
  const letters = [...alphabet];
  let width = 1;
  while (letters.length ** width < count) width += 1;
  const labels: string[] = [];
  for (let n = 0; n < count; n += 1) {
    let rest = n;
    let label = "";
    for (let i = 0; i < width; i += 1) {
      label = (letters[rest % letters.length] ?? "") + label;
      rest = Math.floor(rest / letters.length);
    }
    labels.push(label);
  }
  return labels;
}

export function matchHints(labels: readonly string[], typed: string): number[] {
  return labels.flatMap((label, index) => (label.startsWith(typed) ? [index] : []));
}

function onScreen(el: HTMLElement): boolean {
  if (el.matches(":disabled") || el.closest("[inert]") !== null) return false;
  const box = el.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
}

let active = false;

function typedAfter(typed: string, e: KeyboardEvent): string | undefined {
  if (e.key === "Backspace") return typed.slice(0, -1);
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) return typed + e.key.toLowerCase();
  return undefined;
}

function activate(target: HTMLElement): void {
  target.focus();
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement)) target.click();
}

export function startHints(): void {
  if (active) return;
  const targets = [...scopeOf().querySelectorAll<HTMLElement>(SELECTOR)].filter(onScreen);
  if (targets.length === 0) return;
  active = true;
  const labels = hintLabels(targets.length);
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none";
  const tags = targets.map((el, index) => {
    const box = el.getBoundingClientRect();
    const tag = document.createElement("span");
    tag.textContent = labels[index] ?? "";
    tag.style.cssText = `position:fixed;left:${Math.max(0, box.left)}px;top:${Math.max(0, box.top)}px;padding:0 4px;font:700 12px/16px var(--font-mono);text-transform:uppercase;background:var(--color-accent);color:var(--color-accent-ink);border:1px solid var(--color-bg)`;
    layer.appendChild(tag);
    return tag;
  });
  layer.setAttribute("popover", "manual");
  layer.style.cssText += ";background:transparent;border:0;padding:0;margin:0;width:100vw;height:100vh;overflow:visible";
  document.body.appendChild(layer);
  if (typeof layer.showPopover === "function") layer.showPopover();
  let typed = "";
  const finish = (): void => {
    document.removeEventListener("keydown", onKey, true);
    layer.remove();
    active = false;
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey && e.key.toLowerCase() === "c") {
      finish();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      finish();
      return;
    }
    const next = typedAfter(typed, e);
    if (next === undefined) return;
    typed = next;
    const hits = matchHints(labels, typed);
    if (hits.length === 0) {
      finish();
      return;
    }
    tags.forEach((tag, index) => {
      tag.style.display = hits.includes(index) ? "" : "none";
    });
    const only = hits[0];
    if (hits.length !== 1 || only === undefined) return;
    const target = targets[only];
    finish();
    if (target !== undefined) activate(target);
  };
  document.addEventListener("keydown", onKey, true);
}
