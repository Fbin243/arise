import type { ButtonHTMLAttributes } from "react";
import { button } from "../ui";
import { Icon, type IconName } from "./Icon";
import { IconButton, type IconButtonTone } from "./IconButton";
import type { ActionId } from "../shortcuts";

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconName;
  label: string;
  showLabel?: boolean;
  tone?: IconButtonTone;
  shortcutAction?: ActionId;
}

export function ActionButton({ icon, label, showLabel = false, tone = "neutral", shortcutAction, className, title = label, type = "button", ...props }: Props) {
  if (!showLabel) return <IconButton {...props} type={type} icon={icon} label={label} title={title} tone={tone} shortcutAction={shortcutAction} className={className} />;
  return (
    <button {...props} type={type} title={title} className={`inline-flex items-center justify-center gap-2 ${className ?? button}`}>
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
}
