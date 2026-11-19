import type { ReactNode } from "react";
import { sectionTitle } from "../ui";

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
      className="group shrink-0"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        if (next !== open) onToggle?.(next);
      }}
    >
      <summary className={`${sectionTitle} cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden`}>
        <svg
          aria-hidden="true"
          width="10"
          height="10"
          viewBox="0 0 10 10"
          className="shrink-0 transition-transform duration-150 group-open:rotate-90"
        >
          <path d="M3 1 L8 5 L3 9" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        <span className="flex min-w-0 flex-1 items-center gap-2">{title}</span>
        {actions}
      </summary>
      {children}
    </details>
  );
}
