import { useId, useLayoutEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useSettings } from "../settings-store";
import { tooltipBindings, tooltipLabel, tooltipPosition } from "../tooltip";
import { useTooltipTarget } from "../use-tooltip-target";
import { KeyCombo } from "./Kbd";
import { TIP_EXIT_MS } from "../motion";
import { Presence, usePresenceState } from "./Presence";

function Tooltip({ target, id }: { target: HTMLElement; id: string }) {
  const state = usePresenceState();
  const ref = useRef<HTMLDivElement>(null);
  const settings = useSettings();
  const label = useMemo(() => tooltipLabel(target), [target]);
  const bindings = tooltipBindings(target, settings);
  useLayoutEffect(() => {
    const tooltip = ref.current;
    if (!tooltip || !target.isConnected) return;
    const describedBy = target.getAttribute("aria-describedby");
    target.setAttribute("aria-describedby", [describedBy, id].filter(Boolean).join(" "));
    const titles = [target, ...target.querySelectorAll<HTMLElement>("[title]")].flatMap((node) => {
      const title = node.getAttribute("title");
      if (title === null) return [];
      node.removeAttribute("title");
      return [{ node, title }];
    });
    tooltip.showPopover?.();
    return () => {
      if (describedBy === null) target.removeAttribute("aria-describedby");
      else target.setAttribute("aria-describedby", describedBy);
      for (const { node, title } of titles) node.setAttribute("title", title);
    };
  }, [target, id]);
  useLayoutEffect(() => {
    const tooltip = ref.current;
    if (!tooltip) return;
    const position = tooltipPosition(target.getBoundingClientRect(), tooltip.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight });
    tooltip.style.left = `${position.left}px`;
    tooltip.style.top = `${position.top}px`;
  });
  return <div ref={ref} id={id} role="tooltip" popover="manual" data-state={state}
    className="motion-tip icon-tooltip">
    <span className="min-w-0 wrap-anywhere">{label}</span>
    {bindings.length > 0 && <span data-tooltip-shortcuts="" aria-label="Keyboard shortcut">
      {bindings.map((binding) => <KeyCombo key={binding} binding={binding} />)}
    </span>}
  </div>;
}

export function IconTooltip() {
  const id = useId();
  const { target } = useTooltipTarget(id);
  return <Presence show={target !== null} duration={TIP_EXIT_MS}>
    {target && createPortal(<Tooltip target={target} id={id} />, target.closest("dialog[open]") ?? document.body)}
  </Presence>;
}
