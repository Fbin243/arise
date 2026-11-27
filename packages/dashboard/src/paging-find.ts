import { useCallback, useMemo, useState } from "react";
import { useFindDocuments } from "./page-find-index";
import { usePageFindQuery } from "./page-find-state";

export interface FindRow {
  "data-find-document": string | undefined;
  "data-page-find-indexed": string | undefined;
}

export function usePagingFind<T>(items: readonly T[], text: ((item: T) => string) | undefined, size: number) {
  const query = usePageFindQuery().trim();
  const [element, findRef] = useState<HTMLElement | null>(null);
  const root = useMemo(() => ({ current: element }), [element]);
  const [selected, setSelected] = useState({ query: "", index: 0 });
  const project = useMemo(() => {
    const cache = new WeakMap<object, string>();
    return (item: T): string => {
      if (!text) return "";
      if (typeof item !== "object" || item === null) return text(item);
      const known = cache.get(item);
      if (known !== undefined) return known;
      const value = text(item);
      cache.set(item, value);
      return value;
    };
  }, [text]);
  const documents = useMemo(() => text ? items.map((item, index) => ({ key: String(index), text: project(item) })) : [], [items, text, project]);
  const indexed = useFindDocuments(root, documents, (key) => {
    const index = Number(key);
    setSelected((previous) => previous.query === query && previous.index === index ? previous : { query, index });
  });
  const props = useMemo(() => new Map(items.map((item, index) => [item, {
    "data-find-document": text ? String(index) : undefined,
    "data-page-find-indexed": text && indexed ? "" : undefined,
  }])), [items, text, indexed]);
  const findProps = useCallback((item: T): FindRow => props.get(item) ?? {
    "data-find-document": undefined, "data-page-find-indexed": undefined,
  }, [props]);
  return {
    findRef, findProps,
    page: query && selected.query === query ? Math.floor(selected.index / size) + 1 : null,
  };
}
