import { useCallback, useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { findInPage, samePageMatches, type PageMatch } from "../page-find";
import { highlightMatches, revealPageMatch } from "../page-find-highlight";
import { PAGE_FIND_EVENT, PageFindContext } from "../page-find-state";
import { useFindTop } from "../page-find-position";
import { indexedMatches, PAGE_FIND_INDEX_EVENT, PageFindSources, type FindSource } from "../page-find-index";
import { useDismissLayer } from "../use-dismiss-layer";
import { Icon } from "./Icon";

interface FindScope {
  root: HTMLElement;
  restore: HTMLElement | null;
}

function useMatches(root: HTMLElement, query: string) {
  const sources = useContext(PageFindSources);
  const [found, setFound] = useState<{ query: string; matches: PageMatch[] }>({ query: "", matches: [] });
  useEffect(() => {
    let timer: number;
    let cancelled = false;
    let cancelIndex: (() => void) | undefined;
    const scan = () => {
      if (cancelled) return;
      window.clearTimeout(timer);
      cancelIndex?.();
      timer = window.setTimeout(() => {
        if (cancelled) return;
        const visible = findInPage(root, query);
        cancelIndex = indexedMatches(root, query, sources ?? new Set(), (indexed) => {
          if (cancelled) return;
          const next = [...visible, ...indexed].sort((a, b) => {
            if (a.element === b.element) return (a.order ?? 0) - (b.order ?? 0) || a.start - b.start;
            return a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
          });
          setFound((previous) =>
            previous.query === query && samePageMatches(previous.matches, next) ? previous : { query, matches: next },
          );
        });
      }, 60);
    };
    scan();
    const observer = new MutationObserver((records) => {
      if (
        records.some((record) => {
          const element = record.target instanceof Element ? record.target : record.target.parentElement;
          return !element?.closest("[data-page-find]");
        })
      ) scan();
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["open", "hidden", "class"] });
    root.addEventListener("input", scan);
    document.addEventListener(PAGE_FIND_INDEX_EVENT, scan);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      cancelIndex?.();
      observer.disconnect();
      root.removeEventListener("input", scan);
      document.removeEventListener(PAGE_FIND_INDEX_EVENT, scan);
    };
  }, [root, query, sources]);
  return found.query === query ? found.matches : [];
}

function useScopeClose(scope: FindScope, onClose: () => void): void {
  useEffect(() => {
    const check = () => {
      if (!scope.root.isConnected || (scope.root.tagName === "DIALOG" && !scope.root.hasAttribute("open"))) onClose();
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
    return () => observer.disconnect();
  }, [scope, onClose]);
}

function useFindFocus(input: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [input]);
  useEffect(() => {
    const focus = () => {
      input.current?.focus();
      input.current?.select();
    };
    document.addEventListener(PAGE_FIND_EVENT, focus);
    return () => document.removeEventListener(PAGE_FIND_EVENT, focus);
  }, [input]);
}

function navigateMatches(event: KeyboardEvent<HTMLDivElement>, input: HTMLInputElement | null, step: (direction: number) => void): void {
  if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.target === input) return;
  const enter = event.key === "Enter" && event.target === event.currentTarget;
  if (event.key === "j" || event.key === "k" || enter) {
    event.preventDefault();
    event.stopPropagation();
    step(event.key === "k" || (enter && event.shiftKey) ? -1 : 1);
  } else if (event.key === "h" || event.key === "/") {
    event.preventDefault();
    event.stopPropagation();
    input?.focus();
    input?.select();
  }
}

function FindControls({ enabled, step, onClose }: { enabled: boolean; step: (direction: number) => void; onClose: () => void }) {
  return (
    <>
      <button type="button" className="icon-action text-accent" aria-label="Previous match" title="Previous match (k)" disabled={!enabled} onClick={() => step(-1)}>
        <Icon name="back" />
      </button>
      <button type="button" className="icon-action text-accent" aria-label="Next match" title="Next match (j)" disabled={!enabled} onClick={() => step(1)}>
        <Icon name="forward" />
      </button>
      <button type="button" className="icon-action text-muted" aria-label="Close page search" onClick={onClose}>
        <Icon name="close" />
      </button>
    </>
  );
}

function FindBar({ scope, query, onQuery, onClose }: {
  scope: FindScope;
  query: string;
  onQuery: (value: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(0);
  const matches = useMatches(scope.root, query);
  const index = Math.min(active, Math.max(0, matches.length - 1));
  const current = query.trim() === "" ? undefined : matches[index];
  const top = useFindTop(scope.root);
  const step = (direction: number) => setActive((index + direction + matches.length) % Math.max(1, matches.length));
  useDismissLayer(true, ref, onClose);
  useScopeClose(scope, onClose);
  useFindFocus(input);
  useEffect(() => highlightMatches(matches, current), [matches, current]);
  useEffect(() => {
    current?.reveal?.();
    return current ? revealPageMatch(current) : undefined;
  }, [current]);
  return createPortal(
    <div
      ref={ref}
      role="search"
      aria-label="Find in page"
      data-page-find=""
      tabIndex={-1}
      onKeyDown={(event) => navigateMatches(event, input.current, step)}
      style={{ top }}
      className="fixed right-4 z-60 flex w-[min(32rem,calc(100%-2rem))] items-center gap-1 border border-accent/50 bg-panel p-1.5 text-fg shadow-xl max-sm:right-2 max-sm:w-[calc(100%-1rem)]"
    >
      <Icon name="search" className="mx-2 text-accent" />
      <input
        ref={input}
        type="text"
        aria-label="Find in page"
        placeholder="Find in page…"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          onQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.key !== "Enter") return;
          event.preventDefault();
          step(event.shiftKey ? -1 : 1);
          ref.current?.focus({ preventScroll: true });
        }}
        className="min-w-0 flex-1 border-0 bg-transparent px-1 py-2 text-sm text-fg outline-none placeholder:text-muted"
      />
      <span role="status" aria-live="polite" className="shrink-0 font-mono text-xs text-muted">
        {`${String(current ? index + 1 : 0)} / ${String(matches.length)}`}
      </span>
      <FindControls enabled={!!current} step={step} onClose={onClose} />
    </div>,
    scope.root.closest("dialog[open]") ?? document.body,
  );
}

export function PageFindScope({ pageKey, children }: { pageKey: string; children: ReactNode }) {
  const sources = useRef(new Set<FindSource>());
  const [scope, setScope] = useState<FindScope | null>(null);
  const [query, setQuery] = useState("");
  const previousPage = useRef(pageKey);
  const close = useCallback(() => {
    scope?.restore?.focus({ preventScroll: true });
    setScope(null);
    setQuery("");
  }, [scope]);
  useEffect(() => {
    if (previousPage.current !== pageKey) {
      previousPage.current = pageKey;
      setScope(null);
      setQuery("");
    }
  }, [pageKey]);
  useEffect(() => {
    const open = () => {
      setScope((previous) => {
        const dialogs = [...document.querySelectorAll<HTMLElement>("dialog[open]")];
        const root = dialogs.at(-1) ?? document.getElementById("main");
        if (previous?.root === root) return previous;
        return root ? { root, restore: document.activeElement instanceof HTMLElement ? document.activeElement : null } : null;
      });
    };
    document.addEventListener(PAGE_FIND_EVENT, open);
    return () => document.removeEventListener(PAGE_FIND_EVENT, open);
  }, []);
  return (
    <PageFindSources.Provider value={sources.current}><PageFindContext.Provider value={query}>
      {children}
      {scope && <FindBar scope={scope} query={query} onQuery={setQuery} onClose={close} />}
    </PageFindContext.Provider></PageFindSources.Provider>
  );
}
