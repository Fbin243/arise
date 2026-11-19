const TEXT_TYPES = ["", "text", "search", "email", "url", "password", "number", "tel"];
const POINTER_GRACE_MS = 400;
const EXEMPT = "dialog[aria-label='Command palette'], [data-edit-always]";

export type EditMode = "navigate" | "edit";
export type EditKey = "start" | "stop" | "leave" | null;

export function isTextKind(tag: string, type: string): boolean {
  const name = tag.toUpperCase();
  if (name === "TEXTAREA") return true;
  return name === "INPUT" && TEXT_TYPES.includes(type.toLowerCase());
}

export function editKey(mode: EditMode, chord: string | null, hasSelection: boolean): EditKey {
  if (chord === null) return null;
  if (mode === "navigate") return chord === "Enter" ? "start" : null;
  if (chord === "Escape") return "stop";
  if (chord === "ctrl+c" && !hasSelection) return "stop";
  return null;
}

type Field = HTMLInputElement | HTMLTextAreaElement;

function fieldOf(target: EventTarget | null): Field | null {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return null;
  return isTextKind(target.tagName, target instanceof HTMLInputElement ? target.type : "") ? target : null;
}

export function modeOf(el: Field): EditMode | null {
  const value = el.dataset.navMode;
  return value === "navigate" || value === "edit" ? value : null;
}

function hold(el: Field): void {
  if (el.readOnly) return;
  el.dataset.navOwned = "1";
  el.readOnly = true;
  el.dataset.navMode = "navigate";
}

export function startEditing(el: Field): void {
  if (el.dataset.navOwned === "1") {
    el.readOnly = false;
    delete el.dataset.navOwned;
  }
  el.dataset.navMode = "edit";
}

function stopEditing(el: Field): void {
  hold(el);
  el.dataset.navMode = "navigate";
}

function release(el: Field): void {
  if (el.dataset.navOwned === "1") el.readOnly = false;
  delete el.dataset.navOwned;
  delete el.dataset.navMode;
}

export function focusEditing(el: HTMLElement): void {
  el.focus();
  const field = fieldOf(el);
  if (field !== null) startEditing(field);
}

export function handleEditKey(event: KeyboardEvent, chord: string | null): boolean {
  const field = fieldOf(event.target);
  if (field === null) return false;
  const mode = modeOf(field);
  if (mode === null) return false;
  const selected = field.selectionStart !== field.selectionEnd;
  const action = editKey(mode, chord, selected);
  if (action === null) return false;
  event.preventDefault();
  if (action === "start") startEditing(field);
  else stopEditing(field);
  return true;
}

export function installEditMode(): () => void {
  let pointerAt = 0;
  const onPointer = () => {
    pointerAt = Date.now();
  };
  const onFocusIn = (event: FocusEvent) => {
    const field = fieldOf(event.target);
    if (field === null || modeOf(field) !== null) return;
    if (field.closest(EXEMPT) !== null) return;
    if (Date.now() - pointerAt < POINTER_GRACE_MS) {
      field.dataset.navMode = "edit";
      return;
    }
    hold(field);
  };
  const onFocusOut = (event: FocusEvent) => {
    const field = fieldOf(event.target);
    if (field === null || document.activeElement === field) return;
    release(field);
  };
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("focusout", onFocusOut);
  return () => {
    document.removeEventListener("pointerdown", onPointer, true);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("focusout", onFocusOut);
  };
}
