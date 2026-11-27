import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { useFindReveal } from "../page-find-state";

interface Props {
  summary: ReactNode;
  children: ReactNode;
  text: string;
  active?: boolean;
  className?: string;
  busy?: boolean;
  forceOpen?: boolean | number;
  indexed?: boolean;
  detailsRef?: RefObject<HTMLDetailsElement | null>;
}

export function DeferredDetails({ summary, children, text, active = false, className, busy, forceOpen = false, indexed = false, detailsRef }: Props) {
  const [open, setOpen] = useState(active);
  useEffect(() => setOpen(active), [active]);
  useEffect(() => { if (forceOpen) setOpen(true); }, [forceOpen]);
  useFindReveal(indexed ? "" : text, () => setOpen(true), !indexed && !open);
  return (
    <details ref={detailsRef} className={className} open={open} aria-busy={busy || undefined} onToggle={(event) => setOpen(event.currentTarget.open)}>
      {summary}
      {open && children}
    </details>
  );
}
