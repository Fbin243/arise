import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useState } from "react";
import { useFindDocuments } from "../../page-find-index";

const INITIAL_RECT = { width: 1024, height: 640 };

export function useVirtualRows<T>(items: readonly T[], text: (item: T) => string, rowHeight: number) {
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const root = useMemo(() => ({ current: element }), [element]);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => element,
    estimateSize: () => rowHeight,
    overscan: 16,
    initialRect: INITIAL_RECT,
  });
  const documents = useMemo(() => items.map((item, index) => ({ key: String(index), text: text(item) })), [items, text]);
  const indexed = useFindDocuments(root, documents, (key) => virtualizer.scrollToIndex(Number(key), { align: "center" }));
  return { ref, virtualizer, indexed };
}
