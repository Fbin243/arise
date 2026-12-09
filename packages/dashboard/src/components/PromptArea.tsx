import type { KeyboardEvent } from "react";
import { field } from "../ui";

interface Props {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  rows?: number;
  className?: string;
  enterSends?: boolean;
}

function submitOnShortcut(event: KeyboardEvent<HTMLTextAreaElement>, enterSends: boolean) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
  const shortcut = event.metaKey || event.ctrlKey;
  if (!shortcut && (!enterSends || event.shiftKey || event.altKey)) return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
}

export function PromptArea({ value, onChange, label, placeholder, rows = 3, className = "", enterSends = false }: Props) {
  return (
    <textarea
      className={`${field} min-h-16 w-full resize-y ${className}`}
      value={value}
      rows={rows}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => submitOnShortcut(event, enterSends)}
      placeholder={placeholder ?? label}
      aria-label={label}
      title={enterSends ? "Enter sends, Shift + Enter adds a line" : "Enter adds a line, Ctrl or Cmd + Enter sends"}
    />
  );
}
