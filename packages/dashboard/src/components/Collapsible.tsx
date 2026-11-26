import type { ReactNode } from "react";
import { sectionTitle } from "../ui";
import { Icon } from "./Icon";

interface Props {
  title: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  open?: boolean;
  onToggle?: (open: boolean) => void;
}

export function Collapsible({ title, children, actions, open = true, onToggle }: Props) {
  return (
    <details
      className="motion-details group shrink-0"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        if (next !== open) onToggle?.(next);
      }}
    >
      <summary className={`${sectionTitle} cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden`}>
        <Icon name="right" className="transition-transform duration-150 group-open:rotate-90" />
        <span className="flex min-w-0 flex-1 items-center gap-2">{title}</span>
        {actions}
      </summary>
      {children}
    </details>
  );
}
