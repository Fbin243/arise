export function leavesField(chord: string | null, hasSelection: boolean): boolean {
  return chord === "ctrl+c" && !hasSelection;
}

export function handleEditKey(event: KeyboardEvent, chord: string | null): boolean {
  const field = event.target;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return false;
  if (!leavesField(chord, field.selectionStart !== field.selectionEnd)) return false;
  event.preventDefault();
  field.blur();
  return true;
}
