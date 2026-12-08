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
  pinned?: boolean;
  onUserToggle?: (open: boolean) => void;
}

export function DeferredDetails({ summary, children, text, active = false, className, busy, forceOpen = false, indexed = false, detailsRef, retainOnInactive = false, pinned = false, onUserToggle }: Props) {
  const [open, setOpen] = useState(active);
  const choice = useRef<boolean | null>(null);
  const previouslyActive = useRef(active);
  const retain = retainOnInactive || pinned || choice.current === true;
  useLayoutEffect(() => {
    if (choice.current === null && (active || (!retain && previouslyActive.current))) setOpen(active);
    if (active || !retain) previouslyActive.current = active;
  }, [active, retain]);
  useEffect(() => { if (forceOpen) setOpen(true); }, [forceOpen]);
  useFindReveal(indexed ? "" : text, () => setOpen(true), !indexed && !open);
  return (
    <details ref={detailsRef} className={className} open={open} aria-busy={busy || undefined} onToggle={(event) => {
      const next = event.currentTarget.open;
      if (next !== open) {
        choice.current = next;
        onUserToggle?.(next);
      }
      setOpen(next);
    }}>
      {summary}
      {open && children}
    </details>
  );
}
