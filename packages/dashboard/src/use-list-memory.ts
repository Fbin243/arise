import { useEffect, useRef } from "react";
import { itemIdOf, rememberItem, restoreItem } from "./list-nav";
import type { Route } from "./router";

export function useListMemory(route: Route): void {
  const previous = useRef<Route>(route);
  const current = useRef<Route>(route);
  current.current = route;
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      const { tab, id } = current.current;
      const item = itemIdOf(event.target);
      if (id === null && item !== null) rememberItem(tab, item);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);
  useEffect(() => {
    const before = previous.current;
    previous.current = route;
    if (route.id === null && before.id !== null && before.tab === route.tab) restoreItem(route.tab);
  }, [route]);
}
