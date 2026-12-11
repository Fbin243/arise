import { useEffect, useState } from "react";

export const EXIT_MS = 160;
export const TIP_EXIT_MS = 100;
export const COLLAPSE_EXIT_MS = 200;

export type PresenceState = "open" | "closed";

export function motionReduced(): boolean {
  if (typeof document === "undefined") return false;
  const mode = document.documentElement.getAttribute("data-motion");
  if (mode === "reduce") return true;
  if (mode === "full") return false;
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function usePresence(show: boolean, ms: number = EXIT_MS): { mounted: boolean; state: PresenceState } {
  const [lingering, setLingering] = useState(show);
  if (show && !lingering) setLingering(true);
  useEffect(() => {
    if (show) return;
    if (motionReduced()) {
      setLingering(false);
      return;
    }
    const timer = window.setTimeout(() => setLingering(false), ms);
    return () => window.clearTimeout(timer);
  }, [show, ms]);
  return { mounted: show || (lingering && !motionReduced()), state: show ? "open" : "closed" };
}
