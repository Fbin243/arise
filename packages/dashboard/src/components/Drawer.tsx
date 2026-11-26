import { useRef, type ReactNode } from "react";
import { backdrop } from "../ui";
import { useDismissLayer } from "../use-dismiss-layer";
import { usePresenceState } from "./Presence";

export function Drawer({ label, className, onClose, children }: { label: string; className: string; onClose: () => void; children: ReactNode }) {
  const state = usePresenceState();
  const ref = useRef<HTMLElement>(null);
  useDismissLayer(state === "open", ref, onClose);
  return <>
    <div aria-hidden="true" data-state={state} className={`${backdrop} motion-fade`} />
    <aside ref={ref} data-state={state} inert={state === "closed"} className={`${className} motion-drawer`} aria-label={label} data-scroll-panel>
      {children}
    </aside>
  </>;
}
