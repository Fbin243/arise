import type { ComponentPropsWithRef, KeyboardEvent } from "react";
import { field } from "../ui";

interface Props extends Pick<ComponentPropsWithRef<"textarea">,
  "ref" | "onKeyDown" | "aria-activedescendant" | "aria-autocomplete" | "aria-controls" | "aria-describedby"> {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  rows?: number;
  className?: string;
  enterSends?: boolean;
  submitDisabled?: boolean;
}

function submitOnShortcut(event: KeyboardEvent<HTMLTextAreaElement>, enterSends: boolean, disabled: boolean) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.shiftKey || event.altKey) return;
  const shortcut = event.metaKey || event.ctrlKey;
  if (!shortcut && !enterSends) return;
  event.preventDefault();
  if (!disabled) event.currentTarget.form?.requestSubmit();
}

export function PromptArea({ value, onChange, label, placeholder, rows = 3, className = "", enterSends = true, submitDisabled = false, onKeyDown, ...inputProps }: Props) {
  return (
    <textarea
      {...inputProps}
      className={`${field} min-h-16 w-full resize-y ${className}`}
      value={value}
      rows={rows}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        onKeyDown?.(event);
        if (!event.defaultPrevented) submitOnShortcut(event, enterSends, submitDisabled || (enterSends && value.trim() === ""));
      }}
      placeholder={placeholder ?? label}
      aria-label={label}
      title={enterSends ? "Enter sends, Shift + Enter adds a line" : "Enter adds a line, Ctrl or Cmd + Enter sends"}
    />
  );
}
