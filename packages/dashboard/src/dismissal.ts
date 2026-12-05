interface DismissLayer {
  element: () => HTMLElement | null;
  trigger: () => HTMLElement | null;
  close: () => void;
  preserveNavigation?: boolean;
  onTab?: ((event: KeyboardEvent, element: HTMLElement) => void) | undefined;
}

const layers: DismissLayer[] = [];
let users = 0;
let stop: (() => void) | undefined;

function topLayer(): DismissLayer | undefined {
  const visible = layers.filter((layer) => {
    const element = layer.element();
    return element?.isConnected && (element.tagName !== "DIALOG" || element.hasAttribute("open"));
  });
  let top = visible.at(-1);
  for (const layer of visible) {
    if (top?.element()?.contains(layer.element())) top = layer;
  }
  return top;
}

function dismiss(layer: DismissLayer, keyboard: boolean): void {
  layer.close();
  if (!keyboard) return;
  const trigger = layer.trigger();
  const target = trigger?.matches("button, input, [tabindex]") ? trigger : trigger?.querySelector<HTMLElement>("button");
  target?.focus({ preventScroll: true });
}

export function closeTopmost(): boolean {
  const layer = topLayer();
  if (layer) {
    dismiss(layer, true);
    return true;
  }
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused.matches("input, textarea, select, [contenteditable=true]")) {
    focused.blur();
    return true;
  }
  const closers = document.querySelectorAll<HTMLElement>("[aria-label^='Close ']");
  const last = closers.item(closers.length - 1);
  if (last) {
    last.click();
    return true;
  }
  if (focused instanceof HTMLElement && focused !== document.body) focused.blur();
  return false;
}

function outside(layer: DismissLayer, event: MouseEvent): boolean {
  const element = layer.element();
  const target = event.target;
  if (!element || !(target instanceof Node) || layer.trigger()?.contains(target)) return false;
  if (layer.preserveNavigation && navigationTarget(target)) return false;
  if (element.tagName !== "DIALOG") return !element.contains(target);
  if (target !== element) return false;
  const rect = element.getBoundingClientRect();
  return event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom;
}

function navigationTarget(target: Node): boolean {
  const element = target instanceof Element ? target : target.parentElement;
  if (element?.closest("[data-navigation], [data-nav-preview], [data-nav-open]")) return true;
  const link = element?.closest("a")?.getAttribute("href");
  return link?.startsWith("#/") === true;
}

function alias(event: KeyboardEvent): void {
  if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing || event.key.toLowerCase() !== "c") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.repeat) return;
  const target = event.target instanceof Node ? event.target : document;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true, composed: true }));
}

function escape(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
  if (closeTopmost()) event.preventDefault();
}

function tab(event: KeyboardEvent): void {
  if (event.key !== "Tab" || event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
  const layer = topLayer();
  if (!layer?.onTab) return;
  const element = layer.element();
  if (element) layer.onTab(event, element);
}

function listen(): () => void {
  let backdrop: DismissLayer | undefined;
  const down = (event: PointerEvent) => {
    backdrop = undefined;
    if (event.button !== 0) return;
    const layer = topLayer();
    if (!layer || !outside(layer, event)) return;
    if (layer.element()?.tagName === "DIALOG") backdrop = layer;
    else dismiss(layer, false);
  };
  const click = (event: MouseEvent) => {
    const layer = backdrop;
    backdrop = undefined;
    if (!layer || layer !== topLayer() || !outside(layer, event)) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss(layer, false);
  };
  const cancel = () => { backdrop = undefined; };
  window.addEventListener("keydown", alias, true);
  window.addEventListener("keydown", escape);
  window.addEventListener("keydown", tab);
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("click", click, true);
  window.addEventListener("pointercancel", cancel, true);
  return () => {
    window.removeEventListener("keydown", alias, true);
    window.removeEventListener("keydown", escape);
    window.removeEventListener("keydown", tab);
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("click", click, true);
    window.removeEventListener("pointercancel", cancel, true);
  };
}

export function startDismissals(): () => void {
  if (users === 0) stop = listen();
  users += 1;
  return () => {
    users -= 1;
    if (users === 0) {
      stop?.();
      stop = undefined;
    }
  };
}

export function registerDismissLayer(layer: DismissLayer): () => void {
  const release = startDismissals();
  layers.push(layer);
  return () => {
    const index = layers.indexOf(layer);
    if (index >= 0) layers.splice(index, 1);
    release();
  };
}
