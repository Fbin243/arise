import { createContext, useContext, useRef, type ReactNode } from "react";
import { EXIT_MS, usePresence, type PresenceState } from "../motion";

const PresenceContext = createContext<PresenceState>("open");

export function usePresenceState(): PresenceState {
  return useContext(PresenceContext);
}

export function Presence({ show, duration = EXIT_MS, children }: { show: boolean; duration?: number; children: ReactNode }) {
  const { mounted, state } = usePresence(show, duration);
  const last = useRef<ReactNode>(null);
  if (show) last.current = children;
  if (!mounted) return null;
  return <PresenceContext.Provider value={state}>{show ? children : last.current}</PresenceContext.Provider>;
}
