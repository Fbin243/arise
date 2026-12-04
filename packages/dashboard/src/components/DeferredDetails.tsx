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
  pinned?: boolean;
  onUserToggle?: (open: boolean) => void;
}

export function DeferredDetails({ summary, children, text, active = false, className, busy, forceOpen = false, indexed = false, detailsRef, retainOnInactive = false, revealRevision = 0, pinned = false, onUserToggle }: Props) {
  const expanded = active || revealRevision > 0;
  const [open, setOpen] = useState(expanded);
  const userOpened = useRef(false);
  const previouslyExpanded = useRef(expanded);
  const retain = retainOnInactive || pinned || userOpened.current;
  useLayoutEffect(() => {
    if (expanded || (!retain && previouslyExpanded.current)) setOpen(expanded);
    if (expanded || !retain) previouslyExpanded.current = expanded;
  }, [expanded, retain, revealRevision]);
  useEffect(() => { if (forceOpen) setOpen(true); }, [forceOpen]);
  useFindReveal(indexed ? "" : text, () => setOpen(true), !indexed && !open);
  return (
    <details ref={detailsRef} className={className} open={open} aria-busy={busy || undefined} onToggle={(event) => {
      const next = event.currentTarget.open;
      if (next !== open) {
        userOpened.current = next;
        onUserToggle?.(next);
      }
      setOpen(next);
    }}>
      {summary}
      {open && children}
    </details>
  );
}
