import { createContext, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { primaryButton } from "./ui";

interface Navigation {
  following: boolean;
  tailRevealRevision: number;
  isReading: (turn: string | undefined) => boolean;
  subscribeReading: (listener: () => void) => () => void;
  readingEntry: (turn: string | undefined) => string | undefined;
  pause: (reason?: "find") => void;
  revealOlder: (button: HTMLButtonElement, first: string) => void;
}

export const TranscriptNavigation = createContext<Navigation | null>(null);

interface Anchor {
  turn: string | undefined;
  entry: string | undefined;
  offset: number;
  element?: HTMLElement;
}

function firstVisibleTurn(turns: HTMLCollection, top: number) {
  let start = 0;
  let end = turns.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    const turn = turns[middle];
    if (turn && turn.getBoundingClientRect().bottom <= top) start = middle + 1;
    else end = middle;
  }
  return start;
}

function visibleEntry(turn: Element, bounds: DOMRect, selector = "[data-transcript-anchor]"): Anchor | null {
  for (const element of turn.querySelectorAll<HTMLElement>(selector)) {
    const rect = element.getBoundingClientRect();
    if (rect.bottom <= bounds.top || rect.top >= bounds.bottom || rect.height === 0) continue;
    return {
      turn: turn.getAttribute("data-transcript-turn") ?? undefined,
      entry: element.dataset["transcriptAnchor"],
      offset: rect.top - bounds.top,
      element,
    };
  }
  return null;
}

function visibleAnchor(viewport: HTMLElement): Anchor | null {
  const turns = viewport.querySelector("[data-transcript-turns]")?.children;
  if (!turns) return null;
  const bounds = viewport.getBoundingClientRect();
  for (let index = firstVisibleTurn(turns, bounds.top); index < turns.length; index++) {
    const turn = turns[index];
    if (!turn || turn.getBoundingClientRect().top >= bounds.bottom) break;
    const anchor = visibleEntry(turn, bounds);
    if (anchor) return anchor;
  }
  return null;
}

function anchorTarget(viewport: HTMLElement, anchor: Anchor) {
  if (anchor.element && viewport.contains(anchor.element)) return anchor.element;
  const turns = viewport.querySelectorAll<HTMLElement>("[data-transcript-turn]");
  const turn = [...turns].find((element) => element.dataset["transcriptTurn"] === anchor.turn);
  if (!turn) return;
  const elements = turn.querySelectorAll<HTMLElement>("[data-transcript-anchor]");
  return [...elements].find((element) => element.dataset["transcriptAnchor"] === anchor.entry) ?? elements[0];
}

function restoreAnchor(viewport: HTMLElement, anchor: Anchor) {
  const target = anchorTarget(viewport, anchor);
  if (!target) return;
  const offset = target.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  if (Math.abs(offset - anchor.offset) >= 1) viewport.scrollTop += offset - anchor.offset;
}

function useReadingTurn() {
  const reading = useRef<string | undefined>(undefined);
  const listeners = useRef(new Set<() => void>());
  const isReading = useCallback((turn: string | undefined) => reading.current === turn, []);
  const subscribeReading = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);
  const setReadingTurn = useCallback((turn: string | undefined) => {
    if (reading.current === turn) return;
    reading.current = turn;
    for (const listener of listeners.current) listener();
  }, []);
  return { isReading, subscribeReading, setReadingTurn };
}

function useTranscriptScroll(open: boolean, content: ReactNode) {
  const viewport = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const frame = useRef<number | null>(null);
  const anchor = useRef<Anchor | null>(null);
  const top = useRef(0);
  const finding = useRef(false);
  const revealing = useRef(false);
  const follow = useRef(true);
  const [following, setFollowing] = useState(true);
  const [jumpRevision, setJumpRevision] = useState(0);
  const { isReading, subscribeReading, setReadingTurn } = useReadingTurn();
  const capture = useCallback((node: HTMLElement | null) => {
    anchor.current = node ? visibleAnchor(node) : null;
    setReadingTurn(anchor.current?.turn);
  }, [setReadingTurn]);
  const setFollow = useCallback((next: boolean) => {
    follow.current = next;
    setFollowing(next);
  }, []);
  const schedule = useCallback(() => {
    if (!open || frame.current !== null) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null;
      const node = viewport.current;
      if (!node) return;
      if (follow.current) node.scrollTop = Math.max(0, node.scrollHeight - node.clientHeight);
      else if (anchor.current) restoreAnchor(node, anchor.current);
      else capture(node);
      top.current = node.scrollTop;
      finding.current = false;
    });
  }, [open, capture]);
  useLayoutEffect(() => {
    const node = viewport.current;
    const inner = body.current;
    if (!open || !node || !inner) return;
    const observer = typeof window.ResizeObserver === "undefined" ? null : new window.ResizeObserver(schedule);
    observer?.observe(node);
    observer?.observe(inner);
    return () => {
      observer?.disconnect();
      if (frame.current !== null) window.cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [open, schedule]);
  useLayoutEffect(() => { schedule(); }, [content, following, schedule]);
  const pause = useCallback((reason?: "find") => {
    const node = viewport.current;
    finding.current = reason === "find";
    capture(finding.current ? null : node);
    setFollow(false);
    schedule();
  }, [capture, schedule, setFollow]);
  const revealOlder = useCallback((button: HTMLButtonElement, first: string) => {
    const node = viewport.current;
    const group = button.closest("[data-transcript-turn]");
    const turn = group?.getAttribute("data-transcript-turn");
    if (!node || !group || !turn) return;
    anchor.current = visibleEntry(group, node.getBoundingClientRect(), "[data-transcript-entry]") ?? { turn, entry: first, offset: 0 };
    revealing.current = true;
    setReadingTurn(turn);
    setFollow(false);
    schedule();
  }, [schedule, setFollow, setReadingTurn]);
  const onScroll = () => {
    const node = viewport.current;
    if (!open || !node || node.scrollTop === top.current) return;
    const maximum = Math.max(0, node.scrollHeight - node.clientHeight);
    if (node.scrollTop === maximum && top.current > maximum) {
      schedule();
      return;
    }
    top.current = node.scrollTop;
    const nearTail = maximum - node.scrollTop <= 24;
    const next = nearTail && !finding.current && !revealing.current;
    capture(next ? null : node);
    setFollow(next);
  };
  const jump = () => {
    const node = viewport.current;
    if (!node) return;
    revealing.current = false;
    capture(null);
    setJumpRevision((revision) => revision + 1);
    setFollow(true);
    node.focus({ preventScroll: true });
    schedule();
  };
  const readingEntry = useCallback((turn: string | undefined) => {
    const current = anchor.current;
    return current?.turn === turn ? current?.entry : undefined;
  }, []);
  return { viewport, body, following, jumpRevision, isReading, subscribeReading, readingEntry, pause, revealOlder, onScroll, jump };
}

export function TranscriptViewport({ open, live, children }: { open: boolean; live: boolean; children: ReactNode }) {
  const { viewport, body, following, jumpRevision, isReading, subscribeReading, readingEntry, pause, revealOlder, onScroll, jump } = useTranscriptScroll(open, children);
  const wasLive = useRef(live);
  useLayoutEffect(() => { if (live) wasLive.current = true; }, [live]);
  const tailRevealRevision = jumpRevision + Number(live || wasLive.current);
  const navigation = useMemo(() => ({ following, tailRevealRevision, isReading, subscribeReading, readingEntry, pause, revealOlder }), [following, tailRevealRevision, isReading, subscribeReading, readingEntry, pause, revealOlder]);
  return (
    <TranscriptNavigation.Provider value={navigation}>
      <div className="relative border border-line">
        <div ref={viewport} role="region" aria-label="Transcript output" tabIndex={0} className="max-h-[min(65vh,44rem)] min-h-24 overflow-y-auto overscroll-y-contain [overflow-anchor:none] [scrollbar-gutter:stable]" onScroll={onScroll}>
          <div ref={body}>{children}</div>
        </div>
        {!following && (
          <button type="button" className={`${primaryButton} absolute right-4 bottom-3 z-20 shadow-lg`} onClick={jump}>Jump to latest</button>
        )}
      </div>
    </TranscriptNavigation.Provider>
  );
}
