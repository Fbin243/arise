import type { KeyboardEvent } from "react";
import { field } from "../ui";

interface Props {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  rows?: number;
  className?: string;
}

function submitOnShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
  if (!event.metaKey && !event.ctrlKey) return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
}

export function PromptArea({ value, onChange, label, placeholder, rows = 3, className = "" }: Props) {
  return (
    <textarea
      className={`${field} min-h-16 w-full resize-y ${className}`}
      value={value}
      rows={rows}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={submitOnShortcut}
      placeholder={placeholder ?? label}
      aria-label={label}
      title="Enter adds a line, Ctrl or Cmd + Enter sends"
    />
  );
}
