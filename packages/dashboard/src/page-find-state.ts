import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import { searchText } from "./page-find";

export const PageFindContext = createContext("");
export const PAGE_FIND_EVENT = "arise:page-find";

export function requestPageFind(): void {
  document.dispatchEvent(new Event(PAGE_FIND_EVENT));
}

export function usePageFindQuery(): string {
  return useContext(PageFindContext);
}

export function useFindReveal(text: string, reveal: () => void, enabled = true): void {
  const query = usePageFindQuery();
  const indexed = useMemo(() => searchText(text), [text]);
  const needle = searchText(query).trim();
  const callback = useRef(reveal);
  callback.current = reveal;
  useEffect(() => {
    if (enabled && needle !== "" && indexed.includes(needle)) callback.current();
  }, [enabled, indexed, needle]);
}
