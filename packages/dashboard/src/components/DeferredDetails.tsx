import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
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
  revealRevision?: number;
}

export function DeferredDetails({ summary, children, text, active = false, className, busy, forceOpen = false, indexed = false, detailsRef, retainOnInactive = false, revealRevision = 0 }: Props) {
  const expanded = active || revealRevision > 0;
  const [open, setOpen] = useState(expanded);
  const previouslyExpanded = useRef(expanded);
  useLayoutEffect(() => {
    if (expanded || (!retainOnInactive && previouslyExpanded.current)) setOpen(expanded);
    if (expanded || !retainOnInactive) previouslyExpanded.current = expanded;
  }, [expanded, retainOnInactive, revealRevision]);
  useEffect(() => { if (forceOpen) setOpen(true); }, [forceOpen]);
  useFindReveal(indexed ? "" : text, () => setOpen(true), !indexed && !open);
  return (
    <details ref={detailsRef} className={className} open={open} aria-busy={busy || undefined} onToggle={(event) => setOpen(event.currentTarget.open)}>
      {summary}
      {open && children}
    </details>
  );
}
