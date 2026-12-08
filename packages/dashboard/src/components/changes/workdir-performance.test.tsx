import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { type FindSource, indexedMatches, PageFindSources } from "../../page-find-index";
import type { PageMatch } from "../../page-find";
import type { DiffLine, FileChange, FilePatch } from "../../workdir-api";
import { DiffView } from "./DiffView";
import { FileTree } from "./FileTree";
import { changedRows } from "./tree-model";
import { paneLimits, WorkspaceLayout } from "./WorkspaceLayout";
import { resizeValue } from "../ResizeHandle";

const window = new Window({ url: "http://workdir.test" });
const frames = new Map<number, FrameRequestCallback>();
let sequence = 0;
const originals = new Map<string, PropertyDescriptor | undefined>();
class ResizeMock {
  observe() {}
  disconnect() {}
  unobserve() {}
}
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, NodeFilter: window.NodeFilter, Text: window.Text,
  HTMLElement: window.HTMLElement, Event: window.Event, KeyboardEvent: window.KeyboardEvent, getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
Object.defineProperties(window, {
  requestAnimationFrame: { value: (callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; } },
  cancelAnimationFrame: { value: (id: number) => frames.delete(id) },
  ResizeObserver: { value: ResizeMock },
});
Object.defineProperties(window.HTMLElement.prototype, {
  clientHeight: { get: () => 640, configurable: true },
  clientWidth: { get: () => 1024, configurable: true },
  scrollHeight: { get: () => 1_000_000, configurable: true },
});
const { createRoot } = await import("react-dom/client");
afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function frame() {
  await act(async () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  });
}

async function mount(node: ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const sources = new Set<FindSource>();
  await act(async () => root.render(<PageFindSources.Provider value={sources}>{node}</PageFindSources.Provider>));
  await frame();
  const search = (query: string) => new Promise<PageMatch[]>((resolve) => { indexedMatches(container, query, sources, resolve); });
  const settle = async () => {
    await act(async () => {
      for (const node of container.querySelectorAll(".overflow-auto")) node.dispatchEvent(new Event("scroll"));
    });
    await frame();
  };
  const close = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return { container, search, settle, close };
}

function changeOf(index: number): FileChange {
  return { path: `src/dir${String(index % 100)}/file${String(index)}.ts`, from: null, kind: "modified", state: "pending", added: 1, deleted: 0, binary: false };
}

function patchOf(lines: number): FilePatch {
  const body: DiffLine[] = Array.from({ length: lines }, (_, index) => ({ kind: "add", text: `const value${String(index)} = ${String(index)};`, old: null, new: index + 1 }));
  return {
    path: "big.ts",
    from: null,
    binary: false,
    truncated: false,
    hunks: [{ id: "h1", header: `@@ -0,0 +1,${String(lines)} @@`, oldStart: 0, oldLines: 0, newStart: 1, newLines: lines, lines: body }],
  };
}

test("10,000 changed files mount a bounded window and stay searchable", async () => {
  const rows = changedRows(Array.from({ length: 10_000 }, (_, index) => changeOf(index)), new Set());
  expect(rows.length).toBeGreaterThan(10_000);
  const view = await mount(<FileTree rows={rows} selected={null} onSelect={() => undefined} />);
  try {
    const mounted = view.container.querySelectorAll("[role=treeitem]").length;
    expect(mounted).toBeGreaterThan(0);
    expect(mounted).toBeLessThan(100);
    expect(await view.search("file")).toHaveLength(10_000);
    const matches = await view.search("file9876.ts");
    expect(matches).toHaveLength(1);
    const match = matches[0];
    expect(match?.range).toBeNull();
    await act(async () => match?.reveal?.());
    await view.settle();
    const revealed = (await view.search("file9876.ts"))[0];
    expect(revealed?.range?.toString()).toBe("file9876.ts");
    expect(view.container.querySelectorAll("[role=treeitem]").length).toBeLessThan(100);
  } finally {
    await view.close();
  }
});

test("5,000-line diff mounts a bounded window and reveals find results", async () => {
  const view = await mount(<DiffView patch={patchOf(5000)} mode="unified" />);
  try {
    const mounted = view.container.querySelectorAll("[data-find-document]").length;
    expect(mounted).toBeGreaterThan(0);
    expect(mounted).toBeLessThan(100);
    expect(await view.search("const value")).toHaveLength(5000);
    const matches = await view.search("value4321 =");
    expect(matches).toHaveLength(1);
    expect(matches[0]?.range).toBeNull();
    await act(async () => matches[0]?.reveal?.());
    await view.settle();
    const revealed = (await view.search("value4321 ="))[0];
    expect(revealed?.range?.toString()).toBe("value4321 =");
  } finally {
    await view.close();
  }
});

test("line gutters in unified and split views send the selected side without polluting find", async () => {
  const selected: { side: string; line: DiffLine }[] = [];
  for (const mode of ["unified", "split"] as const) {
    const patch = patchOf(3);
    const first = patch.hunks[0]?.lines[0];
    if (!first) throw new Error("missing line");
    first.kind = "context";
    first.old = 6;
    const view = await mount(<DiffView patch={patch} mode={mode} onComment={(selection) => selected.push(selection)} onRevertHunk={() => undefined} />);
    try {
      const button = view.container.querySelector<HTMLButtonElement>('[aria-label="Comment on old line 6"]');
      expect(button).not.toBeNull();
      await act(async () => button?.click());
      expect(selected.at(-1)).toEqual({ side: "old", line: first });
      expect(await view.search("Comment on")).toHaveLength(0);
      expect(view.container.querySelector('[title="Revert hunk"] .sr-only')?.textContent).toBe("Revert hunk");
    } finally {
      await view.close();
    }
  }
});

test("quest workspace preserves interaction alongside independent file and explorer panes", async () => {
  let sent = 0;
  let closed = 0;
  const view = await mount(<WorkspaceLayout viewer={<p>Selected diff</p>} explorer={<p>File tree</p>} onCloseViewer={() => { closed += 1; }}>
    <button type="button" onClick={() => { sent += 1; }}>Steer quest</button>
  </WorkspaceLayout>);
  try {
    const steer = view.container.querySelector<HTMLButtonElement>("[data-workspace-quest] button");
    await act(async () => steer?.click());
    expect(sent).toBe(1);
    expect(view.container.querySelector("[data-workspace-file]")?.textContent).toContain("Selected diff");
    expect(view.container.querySelector("[data-workspace-explorer]")?.textContent).toContain("File tree");
    const handles = view.container.querySelectorAll<HTMLElement>("[role=separator]");
    expect(handles).toHaveLength(2);
    const handle = handles[0];
    await act(async () => handle?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(view.container.querySelector<HTMLElement>(".quest-workspace")?.style.getPropertyValue("--file-width")).not.toBe("");
    const workspace = view.container.querySelector<HTMLElement>(".quest-workspace");
    if (!workspace) throw new Error("Missing workspace");
    Object.defineProperty(workspace, "clientWidth", { get: () => 1400, configurable: true });
    expect(paneLimits(workspace, "explorer")).toMatchObject({ vertical: false, min: 180, max: 1080 });
    expect(view.container.querySelector("[data-workspace-quest-host] [data-scroll-indicator]")).not.toBeNull();
    const close = view.container.querySelector<HTMLButtonElement>('[data-workspace-file] button');
    await act(async () => close?.click());
    expect(closed).toBe(1);
    expect(resizeValue(-10, 180, 600)).toBe(180);
    expect(resizeValue(1000, 180, 600)).toBe(600);
  } finally {
    await view.close();
  }
});
