import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { textFormat, toolBlocks, yamlBlock } from "../log-format";
import { CodeBlock, LogBlocks } from "./LogBlock";
import { Markdown } from "./Markdown";
import { tokenize } from "./shiki-engine";
import { HIGHLIGHT_LIMIT } from "./syntax-highlight";

const window = new Window({ url: "http://log-block.test/" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");
await Promise.all(["json", "typescript", "ts", "bash", "yaml"].map((language) => tokenize([""], language)));

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 180)); });
}

function hasToken(element: Element | null | undefined, text: string): boolean {
  return Array.from(element?.querySelectorAll(".syntax-token") ?? []).some((token) => token.textContent === text);
}

afterAll(async () => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

let root: Root | undefined;
let host: ReturnType<typeof document.createElement> | undefined;

async function render(node: ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  const created = createRoot(host);
  root = created;
  await act(async () => created.render(node));
  await settle();
  return host;
}

afterEach(async () => {
  const current = root;
  if (current) await act(async () => current.unmount());
  host?.remove();
  root = undefined;
});

describe("log blocks", () => {
  it("highlights json, shell and code while keeping the exact text for page find", async () => {
    const blocks = toolBlocks({ name: "write", input: JSON.stringify({ filePath: "a.ts", content: "const a = 1;\nexport { a };" }), output: '{"ok":true}' });
    const view = await render(<><LogBlocks blocks={blocks.input} label="Input" document="0:input" /><LogBlocks blocks={blocks.output} label="Output" document="0:output" /></>);
    const json = view.querySelector<HTMLElement>("[data-find-document='0:input:0']");
    expect(json?.dataset["logFormat"]).toBe("json");
    expect(json?.textContent).toBe('{\n  "filePath": "a.ts"\n}');
    expect(hasToken(json, '"filePath"')).toBe(true);
    const code = view.querySelector<HTMLElement>("[data-find-document='0:input:1']");
    expect(code?.dataset["logFormat"]).toBe("code");
    expect(code?.querySelector("code")?.className).toBe("language-typescript");
    expect(hasToken(code, "const")).toBe(true);
    expect(view.textContent).toContain("Input · content");
    expect(hasToken(view.querySelector("[data-find-document='0:output']"), "true")).toBe(true);
  });

  it("tints added and removed diff lines and keeps the exact text", async () => {
    const blocks = toolBlocks({ name: "edit", input: JSON.stringify({ filePath: "a.ts", oldString: "one\ntwo", newString: "one\nthree" }), output: "" });
    const view = await render(<LogBlocks blocks={blocks.input} label="Input" document="4:input" />);
    const diff = view.querySelector<HTMLElement>("[data-find-document='4:input:1']");
    expect(diff?.dataset["logFormat"]).toBe("diff");
    expect(diff?.textContent).toBe("-one\n-two\n+one\n+three");
    const tones = Array.from(diff?.querySelectorAll("code > span") ?? []).map((line) => line.className);
    expect(tones).toEqual(["block bg-bad/10", "block bg-bad/10", "block bg-ok/10", "block bg-ok/10"]);
  });

  it("shows shell commands highlighted and plain text with links", async () => {
    const blocks = toolBlocks({ name: "bash", input: '{"command":"echo hi | grep h"}', output: "see https://example.test/x" });
    const view = await render(<><LogBlocks blocks={blocks.input} label="Input" document="1:input" /><LogBlocks blocks={blocks.output} label="Output" document="1:output" /></>);
    const shell = view.querySelector<HTMLElement>("[data-find-document='1:input']");
    expect(shell?.dataset["logFormat"]).toBe("shell");
    expect(shell?.querySelector(".syntax-token")).not.toBeNull();
    const text = view.querySelector<HTMLElement>("[data-find-document='1:output']");
    expect(text?.dataset["logFormat"]).toBe("text");
    expect(text?.querySelector(".syntax-token")).toBeNull();
    expect(text?.querySelector("a")?.getAttribute("href")).toBe("https://example.test/x");
  });

  it("keeps long output collapsed and skips highlighting beyond the limit", async () => {
    const lines = Array.from({ length: 200 }, (_, index) => `"line ${String(index)}"`).join(",\n");
    const blocks = toolBlocks({ name: "read", input: '{"filePath":"a.json"}', output: `[${lines}]` });
    const view = await render(<LogBlocks blocks={blocks.output} label="Output" document="2:output" />);
    const button = view.querySelector<HTMLButtonElement>("button[aria-label='Show full value']");
    expect(button).not.toBeNull();
    await act(async () => button?.click());
    expect(view.querySelector("[data-find-document='2:output']")?.textContent).toBe(blocks.output[0]?.text);
    const huge = "x".repeat(HIGHLIGHT_LIMIT + 1);
    await act(async () => root?.render(<LogBlocks blocks={[{ kind: "code", language: "typescript", label: "", text: huge }]} label="Output" document="3:output" />));
    await settle();
    expect(view.querySelector("[data-find-document='3:output'] .syntax-token")).toBeNull();
  });

  it("highlights fenced code in agent messages by its language", async () => {
    const view = await render(<Markdown text={"Run:\n\n```ts\nconst a = 1;\n```\n\n```text\nconst b\n```"} />);
    const blocks = view.querySelectorAll("pre code");
    const shikiToken = (element: Element | undefined) => Array.from(element?.querySelectorAll<HTMLElement>("span[style]") ?? []).find((token) => token.style.getPropertyValue("--sdm-c") !== "" && token.textContent === "const");
    for (let attempt = 0; attempt < 100 && !shikiToken(blocks[0]); attempt += 1) await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(shikiToken(blocks[0])).toBeDefined();
    expect(shikiToken(blocks[1])).toBeUndefined();
    expect(blocks[1]?.textContent).toBe("const b");
  });

  it("keeps markdown table columns at word width instead of breaking every letter", async () => {
    const view = await render(<Markdown text={"| Case | Assertion |\n| --- | --- |\n| B1 Readiness | `curl` GET `/health` gives 200 |"} />);
    const className = view.firstElementChild?.className ?? "";
    expect(className).toContain("wrap-break-word");
    expect(className).not.toContain("wrap-anywhere");
    expect(view.querySelector("table td code")?.textContent).toBe("curl");
  });

  it("renders standalone yaml and json blocks with the full text when asked", async () => {
    const lines = Array.from({ length: 200 }, (_, index) => `{"n":${String(index)}}`).join(",");
    const view = await render(<><CodeBlock block={yamlBlock({ run: "deploy" })} document="yaml" /><CodeBlock block={textFormat(`[${lines}]`)} document="full" full /></>);
    const yaml = view.querySelector<HTMLElement>("[data-find-document='yaml']");
    expect(yaml?.querySelector("code")?.className).toBe("language-yaml");
    expect(hasToken(yaml, "run")).toBe(true);
    expect(view.querySelector("button[aria-label='Show full value']")).toBeNull();
    expect(view.querySelector("[data-find-document='full']")?.textContent).toBe(textFormat(`[${lines}]`).text);
  });

  it("debounces streaming updates, preserves CRLF and discards obsolete text", async () => {
    const block = (text: string) => <CodeBlock block={{ kind: "code", language: "ts", label: "", text }} full />;
    const view = await render(block("const initial = 0;"));
    expect(hasToken(view, "const")).toBe(true);
    await act(async () => root?.render(block("const obsolete = 1;")));
    expect(view.querySelector(".syntax-token")).toBeNull();
    const final = "/* start\r\nend */\r\nconst latest = '<unsafe>';\r\n";
    await act(async () => root?.render(block(final)));
    expect(view.textContent).toBe(final);
    expect(view.querySelector(".syntax-token")).toBeNull();
    await settle();
    expect(view.textContent).toBe(final);
    expect(view.innerHTML).not.toContain("<unsafe>");
    expect(hasToken(view, "const")).toBe(true);
    expect(view.querySelector(".syntax-token")?.getAttribute("style")).toContain("--syntax-dark");
  });

  it("keeps unsupported and excessive-line blocks as plain searchable text", async () => {
    const text = "x\n".repeat(5001);
    const view = await render(<><CodeBlock block={{ kind: "code", language: "ts", label: "", text }} full /><CodeBlock block={{ kind: "code", language: "not-a-language", label: "", text: "unknown" }} full /><CodeBlock block={{ kind: "code", language: "ts", label: "", text: `const long = '${"x".repeat(3000)}';` }} full /></>);
    expect(view.querySelector(".syntax-token")).toBeNull();
    expect(view.querySelector("code")?.textContent).toBe(text);
    expect(view.textContent).toContain("unknown");
  });
});
