import { useLayoutEffect, useRef, useState } from "react";
import { usePageFindQuery } from "./page-find-state";

export interface TranscriptAnchor {
  key: string;
  offset: number;
}

export function nearTranscriptTail(view: { scrollHeight: number; scrollTop: number; clientHeight: number }): boolean {
  return view.scrollHeight - view.scrollTop - view.clientHeight <= 32;
}

export function transcriptAnchor(view: HTMLElement): TranscriptAnchor | null {
  const top = view.getBoundingClientRect().top;
  for (const entry of view.querySelectorAll<HTMLElement>("[data-log-anchor]")) {
    const rect = entry.getBoundingClientRect();
    if (rect.bottom > top) return { key: entry.dataset["logAnchor"] ?? "", offset: rect.top - top };
  }
  return null;
}

export function restoreTranscriptAnchor(view: HTMLElement, anchor: TranscriptAnchor): void {
  for (const entry of view.querySelectorAll<HTMLElement>("[data-log-anchor]")) {
    if (entry.dataset["logAnchor"] !== anchor.key) continue;
    view.scrollTop += entry.getBoundingClientRect().top - view.getBoundingClientRect().top - anchor.offset;
    return;
  }
}

export function useTranscriptFollow() {
  const searching = usePageFindQuery().trim() !== "";
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const saved = useRef<TranscriptAnchor | null>(null);
  const [following, setFollowing] = useState(true);
  const [anchor, setAnchor] = useState<string | null>(null);
  const scroll = () => {
    const view = viewport.current;
    if (!view) return;
    pinned.current = !searching && nearTranscriptTail(view);
    saved.current = pinned.current ? null : transcriptAnchor(view);
    setFollowing(pinned.current);
    setAnchor(saved.current?.key ?? null);
  };
  const jump = () => {
    const view = viewport.current;
    if (!view) return;
    pinned.current = true;
    saved.current = null;
    setAnchor(null);
    setFollowing(true);
    view.scrollTop = view.scrollHeight;
  };
  useLayoutEffect(() => {
    const view = viewport.current;
    const body = content.current;
    if (!view || !body) return;
    if (searching) {
      pinned.current = false;
      saved.current = null;
      setFollowing(false);
      return;
    }
    const restore = () => {
      if (pinned.current) view.scrollTop = view.scrollHeight;
      else if (saved.current) restoreTranscriptAnchor(view, saved.current);
    };
    restore();
    const resize = new ResizeObserver(restore);
    resize.observe(body);
    return () => resize.disconnect();
  });
  return { viewport, content, following, anchor, scroll, jump };
}
