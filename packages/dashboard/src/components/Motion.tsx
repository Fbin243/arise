import { useState, type ReactNode } from "react";
import { useSettleSpin, type PresenceState } from "../motion";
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

export function Spin({ active, children }: { active: boolean; children: ReactNode }) {
  const { spinning, onIteration } = useSettleSpin(active);
  return <span data-spinning={spinning} onAnimationIteration={onIteration} className="motion-spin inline-flex">{children}</span>;
}
