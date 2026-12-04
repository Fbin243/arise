import { createContext, useContext, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { findInPage, findText, searchText, type PageMatch, type TextMatch } from "./page-find";

export interface FindDocument {
  key: string;
  text: string;
  offset?: number;
  project?: (text: string) => string;
}

export interface FindSource {
  element: HTMLElement;
  matches: (query: string) => Generator<PageMatch[]>;
}

interface IndexedDocument extends FindDocument {
  visible: { text: string; folded: string } | null;
  cached: { query: string; matches: TextMatch[] } | null;
}

export const PageFindSources = createContext<Set<FindSource> | null>(null);
export const PAGE_FIND_INDEX_EVENT = "arise:page-find-index";

function* chunks(root: HTMLElement, query: string, sources: Set<FindSource>): Generator<PageMatch[]> {
  for (const source of sources) {
    if (root.contains(source.element)) yield* source.matches(query);
  }
}

export function indexedMatches(root: HTMLElement, query: string, sources: Set<FindSource>, done: (matches: PageMatch[]) => void): () => void {
  const iterator = chunks(root, query, sources);
  const matches: PageMatch[] = [];
  let timer: number;
  let cancelled = false;
  const step = () => {
    if (cancelled) return;
    const deadline = performance.now() + 8;
    let next = iterator.next();
    while (!next.done) {
      matches.push(...next.value);
      if (performance.now() >= deadline) {
        timer = window.setTimeout(step, 0);
        return;
      }
      next = iterator.next();
    }
    done(matches);
  };
  step();
  return () => { cancelled = true; window.clearTimeout(timer); };
}

export function useFindDocuments(
  root: RefObject<HTMLElement | null>,
  documents: FindDocument[],
  reveal: (key: string, match: TextMatch) => void,
): boolean {
  const sources = useContext(PageFindSources);
  const cache = useRef(new Map<string, IndexedDocument>());
  const indexed = useMemo<IndexedDocument[]>(() => {
    const next = documents.map((document) => {
      const previous = cache.current.get(document.key);
      if (previous?.text === document.text && previous.project === document.project && previous.offset === document.offset) return previous;
      return { ...document, visible: document.project ? null : { text: document.text, folded: searchText(document.text) }, cached: null };
    });
    cache.current = new Map(next.map((document) => [document.key, document]));
    return next;
  }, [documents]);
  const state = useRef({ indexed, reveal });
  state.current = { indexed, reveal };
  useLayoutEffect(() => {
    const element = root.current;
    if (!sources || !element) return;
    element.setAttribute("data-page-find-source", "");
    const source: FindSource = {
      element,
      *matches(query) {
        const needle = searchText(query).trim();
        if (!needle) return;
        const targets = new Map([...element.querySelectorAll<HTMLElement>("[data-find-document]")]
          .filter((node) => node.closest("[data-page-find-source]") === element)
          .map((node) => [node.dataset["findDocument"], node]));
        for (const [order, document] of state.current.indexed.entries()) {
          if (order % 64 === 0) yield [];
          if (!document.visible) {
            const text = document.project?.(document.text) ?? document.text;
            document.visible = { text, folded: searchText(text) };
            yield [];
          }
          if (!document.visible.folded.includes(needle)) continue;
          if (document.cached?.query !== needle) document.cached = { query: needle, matches: findText(document.visible.text, query) };
          const target = targets.get(document.key);
          const rendered = target ? findInPage(target, query, true) : [];
          const ranges = new Map(rendered.map((match) => [match.start + (document.offset ?? 0), match.range]));
          yield document.cached.matches.map((match, index) => ({
            ...match, element, target, range: (document.offset === undefined ? rendered[index]?.range : ranges.get(match.start)) ?? null, control: null,
            order, identity: `${document.key}:${match.start}`, reveal: () => state.current.reveal(document.key, match),
          }));
        }
      },
    };
    sources.add(source);
    return () => { sources.delete(source); element.removeAttribute("data-page-find-source"); };
  }, [root, sources]);
  useLayoutEffect(() => {
    if (!sources) return;
    const event = document.createEvent("Event");
    event.initEvent(PAGE_FIND_INDEX_EVENT, false, false);
    document.dispatchEvent(event);
  }, [indexed, sources]);
  return sources !== null;
}
