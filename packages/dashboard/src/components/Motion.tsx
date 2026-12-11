import { useState, type ReactNode } from "react";
import type { PresenceState } from "../motion";
import { usePresenceState } from "./Presence";

export function Collapse({ state, className = "", children }: { state?: PresenceState; className?: string; children: ReactNode }) {
  const inherited = usePresenceState();
  return (
    <div data-state={state ?? inherited} className="motion-collapse">
      <div className={`min-h-0 overflow-hidden ${className}`}>{children}</div>
    </div>
  );
}

export function Swap({ value, className = "" }: { value: string; className?: string }) {
  const [seen, setSeen] = useState(value);
  const [changed, setChanged] = useState(false);
  if (seen !== value) {
    setSeen(value);
    setChanged(true);
  }
  return <span key={value} className={`${changed ? "motion-swap" : ""} ${className}`.trim()}>{value}</span>;
}
