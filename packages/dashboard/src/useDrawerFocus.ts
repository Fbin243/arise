import { useEffect, useRef } from "react";

const FOCUS_DELAY_MS = 80;
const CLOSE = "aside[aria-label] button[aria-label^='Close ']";

export function useDrawerFocus(active: boolean): void {
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!active) return;
    const from = document.activeElement;
    opener.current = from instanceof HTMLElement && from !== document.body ? from : null;
    const timer = window.setTimeout(() => document.querySelector<HTMLElement>(CLOSE)?.focus({ preventScroll: true }), FOCUS_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      const target = opener.current;
      opener.current = null;
      if (target?.isConnected === true) target.focus({ preventScroll: true });
    };
  }, [active]);
}
