import { useEffect, useRef } from "react";
import { inSidebar, itemIdOf, rememberItem, restoreItem } from "./list-nav";
import type { Route } from "./router";

export function useListMemory(route: Route, suppressRestoration: boolean): void {
  const previous = useRef<Route>(route);
  const current = useRef<Route>(route);
  current.current = route;
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      const { tab } = current.current;
      const item = itemIdOf(event.target);
      if (item !== null && event.target instanceof HTMLElement && event.target.closest("#main")) rememberItem(tab, item);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);
  useEffect(() => {
    const before = previous.current;
    previous.current = route;
    if (!suppressRestoration && route.id === null && before.id !== null && before.tab === route.tab && !inSidebar()) restoreItem(route.tab);
  }, [route, suppressRestoration]);
}
