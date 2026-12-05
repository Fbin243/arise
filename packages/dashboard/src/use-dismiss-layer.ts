import { useEffect, useRef, type RefObject } from "react";
import { registerDismissLayer } from "./dismissal";

interface Options {
  trigger?: RefObject<HTMLElement | null>;
  preserveNavigation?: boolean;
  onTab?: (event: KeyboardEvent, element: HTMLElement) => void;
}

export function useDismissLayer(
  open: boolean,
  element: RefObject<HTMLElement | null>,
  onClose: () => void,
  options?: Options,
): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    return registerDismissLayer({ element: () => element.current, trigger: () => options?.trigger?.current ?? null,
      close: () => close.current(), preserveNavigation: options?.preserveNavigation ?? false, onTab: options?.onTab });
  }, [open, element, options?.trigger, options?.preserveNavigation, options?.onTab]);
}
