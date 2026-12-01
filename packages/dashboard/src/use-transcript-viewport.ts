import { useLayoutEffect, useRef, useState } from "react";
import { usePageFindQuery } from "./page-find-state";
import { createTranscriptViewport, type TranscriptViewport } from "./transcript-viewport";

export function useTranscriptViewport(revision: unknown) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const controller = useRef<TranscriptViewport | null>(null);
  const finding = usePageFindQuery().trim() !== "";
  const state = useRef(finding);
  state.current = finding;
  const [following, setFollowing] = useState(true);
  useLayoutEffect(() => {
    const element = viewport.current;
    const body = content.current;
    if (!element || !body) return;
    const current = createTranscriptViewport(element, setFollowing);
    controller.current = current;
    const read = () => current.read(state.current);
    let frame: number | undefined;
    const schedule = () => {
      if (frame !== undefined) return;
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        current.update(state.current);
      });
    };
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    observer?.observe(element);
    observer?.observe(body);
    element.addEventListener("scroll", read, { passive: true });
    element.addEventListener("toggle", schedule, true);
    window.addEventListener("resize", schedule);
    current.update(state.current);
    return () => {
      controller.current = null;
      observer?.disconnect();
      element.removeEventListener("scroll", read);
      element.removeEventListener("toggle", schedule, true);
      window.removeEventListener("resize", schedule);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, []);
  useLayoutEffect(() => {
    if (revision !== undefined) controller.current?.update(finding);
  }, [revision, finding]);
  return { viewport, content, following, latest: () => controller.current?.latest() };
}
