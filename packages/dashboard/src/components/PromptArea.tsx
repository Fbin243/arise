import type { ComponentPropsWithRef, KeyboardEvent } from "react";
import { field } from "../ui";

const flushField = "min-h-9 resize-none border-0 bg-transparent px-3 py-2 text-md text-fg outline-none placeholder:text-dim";

interface Props extends Pick<ComponentPropsWithRef<"textarea">,
  "ref" | "style" | "onKeyDown" | "aria-activedescendant" | "aria-autocomplete" | "aria-controls" | "aria-describedby"> {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  rows?: number;
  className?: string;
  enterSends?: boolean;
  submitDisabled?: boolean;
  flush?: boolean;
  allowEmpty?: boolean;
}

function submitOnShortcut(event: KeyboardEvent<HTMLTextAreaElement>, enterSends: boolean, disabled: boolean) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.shiftKey || event.altKey) return;
  const shortcut = event.metaKey || event.ctrlKey;
  if (!shortcut && !enterSends) return;
  event.preventDefault();
  if (!disabled) event.currentTarget.form?.requestSubmit();
}

export function PromptArea({ value, onChange, label, placeholder, rows = 3, className = "", enterSends = true, submitDisabled = false, flush = false, allowEmpty = false, onKeyDown, ...inputProps }: Props) {
  return (
    <textarea
      {...inputProps}
      className={`${flush ? flushField : `${field} min-h-16 resize-y`} w-full ${className}`}
      value={value}
      rows={rows}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        onKeyDown?.(event);
        if (!event.defaultPrevented) submitOnShortcut(event, enterSends, submitDisabled || (enterSends && !allowEmpty && value.trim() === ""));
      }}
      placeholder={placeholder ?? label}
      aria-label={label}
      title={enterSends ? "Enter sends, Shift + Enter adds a line" : "Enter adds a line, Ctrl or Cmd + Enter sends"}
    />
  );
}
