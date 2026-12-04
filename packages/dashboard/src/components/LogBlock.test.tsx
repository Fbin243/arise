import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { textFormat, toolBlocks, yamlBlock } from "../log-format";
import { CodeBlock, HIGHLIGHT_LIMIT, LogBlocks } from "./LogBlock";
import { Markdown } from "./Markdown";

const window = new Window({ url: "http://log-block.test/" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");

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
    expect(json?.querySelector(".hljs-attr")?.textContent).toBe('"filePath"');
    const code = view.querySelector<HTMLElement>("[data-find-document='0:input:1']");
    expect(code?.dataset["logFormat"]).toBe("code");
    expect(code?.querySelector("code")?.className).toBe("language-typescript");
    expect(code?.querySelector(".hljs-keyword")?.textContent).toBe("const");
    expect(view.textContent).toContain("Input · content");
    expect(view.querySelector("[data-find-document='0:output'] .hljs-literal")?.textContent).toBe("true");
  });

  it("shows shell commands highlighted and plain text with links", async () => {
    const blocks = toolBlocks({ name: "bash", input: '{"command":"echo hi | grep h"}', output: "see https://example.test/x" });
    const view = await render(<><LogBlocks blocks={blocks.input} label="Input" document="1:input" /><LogBlocks blocks={blocks.output} label="Output" document="1:output" /></>);
    const shell = view.querySelector<HTMLElement>("[data-find-document='1:input']");
    expect(shell?.dataset["logFormat"]).toBe("shell");
    expect(shell?.querySelector("[class^='hljs-']")).not.toBeNull();
    const text = view.querySelector<HTMLElement>("[data-find-document='1:output']");
    expect(text?.dataset["logFormat"]).toBe("text");
    expect(text?.querySelector("[class^='hljs-']")).toBeNull();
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
    expect(view.querySelector("[data-find-document='3:output'] [class^='hljs-']")).toBeNull();
  });

  it("highlights fenced code in agent messages by its language", async () => {
    const view = await render(<Markdown text={"Run:\n\n```ts\nconst a = 1;\n```\n\n```text\nconst b\n```"} />);
    const blocks = view.querySelectorAll("pre code");
    expect(blocks[0]?.querySelector(".hljs-keyword")?.textContent).toBe("const");
    expect(blocks[1]?.querySelector("[class^='hljs-']")).toBeNull();
    expect(blocks[1]?.textContent).toBe("const b\n");
  });

  it("renders standalone yaml and json blocks with the full text when asked", async () => {
    const lines = Array.from({ length: 200 }, (_, index) => `{"n":${String(index)}}`).join(",");
    const view = await render(<><CodeBlock block={yamlBlock({ run: "deploy" })} document="yaml" /><CodeBlock block={textFormat(`[${lines}]`)} document="full" full /></>);
    const yaml = view.querySelector<HTMLElement>("[data-find-document='yaml']");
    expect(yaml?.querySelector("code")?.className).toBe("language-yaml");
    expect(yaml?.querySelector(".hljs-attr")?.textContent).toBe("run:");
    expect(view.querySelector("button[aria-label='Show full value']")).toBeNull();
    expect(view.querySelector("[data-find-document='full']")?.textContent).toBe(textFormat(`[${lines}]`).text);
  });
});
