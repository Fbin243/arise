import type { ComponentPropsWithRef } from "react";
import { iconButton } from "../ui";
import type { ActionId } from "../keymap";
import { Icon, type IconName } from "./Icon";
import { RunningIndicator } from "./RunningIndicator";

export type IconButtonTone = "neutral" | "primary" | "success" | "warning" | "danger";

interface Props extends Omit<ComponentPropsWithRef<"button">, "children"> {
  icon: IconName;
  label: string;
  tone?: IconButtonTone;
  busy?: boolean;
  labelClassName?: string;
  shortcutAction?: ActionId | `${ActionId} ${ActionId}`;
}

export function IconButton({ icon, label, tone = "neutral", busy, labelClassName = "sr-only", shortcutAction, className = "", title = label, type = "button", ...props }: Props) {
  return <button {...props} type={type} aria-label={label} title={title} data-icon-button="" data-shortcut-action={shortcutAction} data-tone={tone}
   aria-busy={busy || undefined} className={`${iconButton} data-[tone=primary]:text-accent data-[tone=success]:text-ok data-[tone=success]:enabled:hover:text-ok data-[tone=warning]:text-warn data-[tone=warning]:enabled:hover:text-warn data-[tone=danger]:text-bad data-[tone=danger]:enabled:hover:text-bad ${className}`}>
    {busy ? <RunningIndicator compact decorative /> : <Icon name={icon} />}
    <span className={labelClassName}>{label}</span>
  </button>;
}
