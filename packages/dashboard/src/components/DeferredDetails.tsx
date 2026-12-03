import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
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
  retainOnInactive?: boolean;
}

export function DeferredDetails({ summary, children, text, active = false, className, busy, forceOpen = false, indexed = false, detailsRef, retainOnInactive = false }: Props) {
  const [open, setOpen] = useState(active);
  const previousActive = useRef(active);
  useEffect(() => {
    if (active || (!retainOnInactive && previousActive.current)) setOpen(active);
    if (active || !retainOnInactive) previousActive.current = active;
  }, [active, retainOnInactive]);
  useEffect(() => { if (forceOpen) setOpen(true); }, [forceOpen]);
  useFindReveal(indexed ? "" : text, () => setOpen(true), !indexed && !open);
  return (
    <details ref={detailsRef} className={className} open={open} aria-busy={busy || undefined} onToggle={(event) => setOpen(event.currentTarget.open)}>
      {summary}
      {open && children}
    </details>
  );
}
