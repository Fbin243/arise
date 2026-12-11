import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import type { TranscriptEntry } from "./api";
import { Entry } from "./TranscriptEntryView";

const diff = "…ns-inbox-check.mjs @@ - const inspectMenu = async (targetMid = null, hoverOnly = false) => {".repeat(4);

function row(entry: TranscriptEntry, active = false) {
  const window = new Window();
  window.document.body.innerHTML = renderToStaticMarkup(<Entry entry={entry} active={active} index={0} indexed={false} selected={0} identity="row" />);
  return { window, summary: window.document.querySelector("summary") };
}

function classes(node: { getAttribute: (name: string) => string | null } | null | undefined): string[] {
  return node?.getAttribute("class")?.split(" ") ?? [];
}

test.each([false, true])("a tool row with a long name and diff summary truncates inside its column (running %p)", async (running) => {
  const entry: TranscriptEntry = {
    kind: "tool", ts: 1, name: `edit-${"long-tool-name-".repeat(12)}END`, summary: diff, input: "{}", output: "", status: running ? "running" : "completed", truncated: false,
  };
  const { window, summary } = row(entry, running);
  try {
    expect(classes(summary)).toContain("min-w-0");
    const name = summary?.querySelector("[data-find-document='0:name']");
    const text = summary?.querySelector("[data-find-document='0:summary']");
    expect(classes(name)).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
    expect(classes(name)).not.toContain("shrink-0");
    expect(name?.getAttribute("title")).toBe(entry.name);
    expect(classes(text)).toEqual(expect.arrayContaining(["min-w-0", "flex-1", "truncate"]));
    expect(text?.getAttribute("title")).toBe(diff);
    if (!running) expect(classes(summary?.lastElementChild)).toContain("shrink-0");
  } finally {
    await window.happyDOM.close();
  }
});

test("no stylesheet rule widens transcript summaries past their row or disables their truncation", async () => {
  const css = await Bun.file(new URL("./styles.css", import.meta.url)).text();
  expect(css).not.toMatch(/summary[^{]*\{[^}]*min-width:\s*max-content/);
  expect(css).not.toMatch(/\.truncate[^{]*\{[^}]*text-overflow:\s*clip/);
});
