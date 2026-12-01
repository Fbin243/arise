import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { useState } from "react";
import { useTranscriptFollow } from "./transcript-follow";
import { TranscriptSessionView } from "./TranscriptPanel";
import type { TranscriptEntry } from "./api";

const initial: TranscriptEntry[] = Array.from({ length: 1000 }, (_, index) => ({
  kind: "text", ts: index + 1, text: `entry ${index}\ncontent`, truncated: false,
}));
let append = () => {};
let grow = () => {};

function Harness() {
  const [entries, setEntries] = useState(initial);
  const follow = useTranscriptFollow();
  append = () => setEntries((previous) => [...previous, { kind: "text", ts: previous.length + 1, text: "new output", truncated: false }]);
  grow = () => setEntries((previous) => previous.map((entry, index) => index === previous.length - 1
    ? { kind: "text", ts: entry.ts, text: "growing output\n".repeat(60), truncated: false }
    : entry));
  return <><div style={{ height: 600 }}>unrelated page content</div>
    <button type="button" onClick={follow.jump}>{follow.following ? "Following" : "Jump to latest"}</button>
    <div ref={follow.viewport} onScroll={follow.scroll} style={{ height: 250, overflowY: "auto", overflowAnchor: "none" }}>
      <div ref={follow.content}><TranscriptSessionView anchor={follow.anchor}
        session={{ sessionId: "browser", agent: "worker", title: "worker", created: 1, cost: 0, entries }} active /></div>
    </div></>;
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

async function exercise(): Promise<string[]> {
  document.body.style.margin = "0";
  const container = document.createElement("main");
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() => root.render(<Harness />));
  await frame();
  const view = container.querySelector<HTMLElement>("[style*='overflow-y']");
  if (!view) throw new Error("Missing viewport");
  const check = (condition: boolean, message: string) => {
    if (!condition) throw new Error(message);
  };
  check(view.scrollHeight - view.scrollTop - view.clientHeight < 2, "initial tail");
  check(view.querySelectorAll("[data-log-anchor]").length < 35, "bounded large fixture");
  flushSync(grow);
  await frame();
  check(view.scrollHeight - view.scrollTop - view.clientHeight < 2, "growing output follows");
  flushSync(append);
  await frame();
  view.scrollTop = 30;
  view.dispatchEvent(new Event("scroll"));
  await frame();
  const anchor = [...view.querySelectorAll<HTMLElement>("[data-log-anchor]")].find((entry) => entry.getBoundingClientRect().bottom > view.getBoundingClientRect().top);
  if (!anchor) throw new Error("Missing visible anchor");
  const key = anchor.dataset["logAnchor"];
  const offset = anchor.getBoundingClientRect().top - view.getBoundingClientRect().top;
  const pageTop = window.scrollY;
  for (let index = 0; index < 5; index++) {
    flushSync(append);
    await frame();
  }
  const restored = [...view.querySelectorAll<HTMLElement>("[data-log-anchor]")].find((entry) => entry.dataset["logAnchor"] === key);
  check(restored !== undefined && Math.abs(restored.getBoundingClientRect().top - view.getBoundingClientRect().top - offset) < 2, "anchor survives Earlier logs migration");
  check(window.scrollY === pageTop, "unrelated page does not scroll");
  container.querySelector<HTMLButtonElement>("button")?.click();
  await frame();
  check(view.scrollHeight - view.scrollTop - view.clientHeight < 2, "jump resumes tail");
  flushSync(append);
  await frame();
  check(view.scrollHeight - view.scrollTop - view.clientHeight < 2, "jump stays pinned");
  root.unmount();
  return ["initial tail", "bounded large fixture", "growing output", "Earlier logs anchor", "local scrolling", "jump and follow"];
}

try {
  const checks = await exercise();
  await fetch("/result", { method: "POST", body: JSON.stringify({ checks }) });
} catch (error) {
  await fetch("/result", { method: "POST", body: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }) });
}
