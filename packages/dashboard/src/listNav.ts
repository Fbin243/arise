const ITEM = "[data-nav-item]";
const OPEN = "[data-nav-open]";
const MAIN = "#main";

export function stepNav(count: number, current: number, delta: number): number {
  if (count <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + delta));
}

function visible(el: HTMLElement): boolean {
  return el.getClientRects().length > 0;
}

function items(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`${MAIN} ${ITEM}`)].filter(visible);
}

function currentItem(list: HTMLElement[]): number {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return -1;
  return list.findIndex((el) => el === active || el.contains(active));
}

function isNative(el: HTMLElement): boolean {
  return el instanceof HTMLButtonElement || el instanceof HTMLAnchorElement;
}

export function moveItem(delta: number): void {
  const list = items();
  const next = list[stepNav(list.length, currentItem(list), delta)];
  if (next === undefined) return;
  if (!isNative(next) && !next.hasAttribute("tabindex")) next.setAttribute("tabindex", "-1");
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "nearest" });
}

export function openItem(): void {
  const list = items();
  const item = list[currentItem(list)];
  if (item === undefined) return;
  const target = isNative(item) ? item : item.querySelector<HTMLElement>(OPEN);
  target?.click();
}

export function focusSearch(): void {
  const input = document.querySelector<HTMLInputElement>(`${MAIN} input[type='search']`);
  if (input === null) return;
  input.focus();
  input.select();
}

export function pageStep(label: "Next page" | "Previous page"): void {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(`${MAIN} button[aria-label='${label}']`)];
  buttons.find((b) => !b.disabled && visible(b))?.click();
}

export function focusMain(): void {
  window.setTimeout(() => document.getElementById("main")?.focus({ preventScroll: true }), 60);
}
