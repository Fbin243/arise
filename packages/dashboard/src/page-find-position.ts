import { useLayoutEffect, useState } from "react";

export function useFindTop(root: HTMLElement): number {
  const [top, setTop] = useState(12);
  useLayoutEffect(() => {
    const headers = [
      document.querySelector<HTMLElement>("[data-page-header]"),
      root.closest("dialog")?.querySelector<HTMLElement>("header"),
    ].filter((element): element is HTMLElement => !!element);
    const update = () => setTop(Math.max(0, ...headers.map((header) => header.getBoundingClientRect().bottom)) + 12);
    update();
    window.addEventListener("resize", update);
    document.addEventListener("scroll", update, true);
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(update);
    for (const header of headers) observer?.observe(header);
    return () => {
      window.removeEventListener("resize", update);
      document.removeEventListener("scroll", update, true);
      observer?.disconnect();
    };
  }, [root]);
  return top;
}
