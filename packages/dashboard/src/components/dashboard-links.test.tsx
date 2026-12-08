import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, createElement, type ReactNode } from "react";
import { ExternalLink } from "./ExternalLink";
import { ExpandableText } from "./ExpandableText";
import { LinkedText, RepositoryLinks } from "./LinkedText";
import { ExpandableMarkdown, Markdown } from "./Markdown";
import { ToastProvider } from "./Toast";
import { repositoryContext } from "../repository-links";
import { LogLine } from "../pages/LogsPage";

const window = new Window({ url: "http://dashboard-links.test/#/quests" });
const linkedMarkdown = [
  "[named #3](https://example.com) [issue label](#3) and **#4**.",
  "See (https://example.com/one), `#7`, and https://example.com/page#9.",
  "", "```", "#8 https://example.com/code", "```",
].join("\n");
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");
const container = document.createElement("div");
document.body.append(container);
let cleanup = () => undefined;

afterEach(async () => {
  await act(async () => cleanup());
  Reflect.deleteProperty(window, "__ARISE_DESKTOP__");
  window.location.hash = "#/quests";
});

afterAll(async () => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function render(node: ReactNode) {
  const root = createRoot(container);
  cleanup = () => { root.unmount(); };
  await act(async () => root.render(<ToastProvider>{node}</ToastProvider>));
}

function named<E extends HTMLElement>(selector: string, label: string): E {
  const element = [...container.querySelectorAll<E>(selector)].find((item) => item.textContent === label);
  if (!element) throw new Error(`Missing ${selector} ${label}`);
  return element;
}

function multilinePreview(text: string): string {
  return `${text}${"\nx".repeat(100)}`;
}

async function expandMessage() {
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Show full message"]');
  expect(button?.textContent).toBe("...");
  await act(async () => button?.click());
}

for (const runtime of ["web", "desktop"]) {
  test(`${runtime} sends external activation to a new browsing context and keeps hash navigation in place`, async () => {
    if (runtime === "desktop") Object.defineProperty(window, "__ARISE_DESKTOP__", { value: true, configurable: true });
    const address = "https://example.com/guide";
    await render(createElement("div", null,
      createElement(ExternalLink, { href: address }, "Guide"),
      createElement(ExternalLink, { dashboard: true, href: "#/settings" }, "Preferences"),
    ));
    const guide = named<HTMLAnchorElement>("a", "Guide");
    const opened: string[][] = [];
    guide.addEventListener("click", (event) => {
      if (!event.defaultPrevented) opened.push([guide.target, guide.href]);
      event.preventDefault();
    });
    await act(async () => guide.click());
    expect(opened).toEqual([[runtime === "desktop" ? "arise-external" : "_blank", address]]);
    expect(guide.rel).toBe("noopener noreferrer");
    const preferences = named<HTMLAnchorElement>("a", "Preferences");
    expect(preferences.target).toBe("");
    await act(async () => preferences.click());
    expect(window.location.hash).toBe("#/settings");
  });
}

test("Markdown links and text references share resolution without rewriting code or existing links", async () => {
  const value = repositoryContext({ "pr.repo": "tools/demo" });
  await render(createElement(RepositoryLinks.Provider, { value },
    createElement(Markdown, { text: linkedMarkdown }),
    createElement("pre", null, createElement(LinkedText, { text: "left  #5\n right" })),
  ));
  expect([...container.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
    ["named #3", "https://example.com"], ["issue label", "https://github.com/tools/demo/issues/3"],
    ["#4", "https://github.com/tools/demo/issues/4"], ["https://example.com/one", "https://example.com/one"],
    ["https://example.com/page#9", "https://example.com/page#9"], ["#5", "https://github.com/tools/demo/issues/5"],
  ]);
  expect(container.querySelectorAll("pre").item(1).textContent).toBe("left  #5\n right");
  expect(container.querySelector("code")?.textContent).toBe("#7");
});

for (const cut of ["url", "named link", "reference"]) {
  test(`assistant Markdown preview links complete destinations but not a cut-off ${cut}`, async () => {
    const value = repositoryContext({ "pr.repo": "tools/demo" });
    const intro = "[named](https://example.com/guide), #123, and https://example.com/bare. ";
    const longUrl = `https://example.com/${"path".repeat(100)}`;
    const valueAtCut = cut === "url" ? longUrl : cut === "reference" ? "#1234567890" : `[later](${longUrl})`;
    const text = multilinePreview(`${intro.padEnd(292, "x")} ${valueAtCut} ${"hidden tail ".repeat(40)}`);
    await render(createElement(RepositoryLinks.Provider, { value }, createElement(ExpandableMarkdown, { text, selected: 0 })));
    const destinations = () => [...container.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);
    expect(destinations()).toEqual([
      ["named", "https://example.com/guide"],
      ["#123", "https://github.com/tools/demo/issues/123"],
      ["https://example.com/bare", "https://example.com/bare"],
    ]);
    expect(container.textContent).not.toContain("hidden tail");
    await expandMessage();
    expect(destinations()).toHaveLength(4);
    expect(container.textContent).toContain("hidden tail");
  });
}

test("assistant Markdown preview shows a clipped single word without a partial link", async () => {
  const text = `https://example.com/${"path".repeat(200)}`;
  await render(<ExpandableMarkdown text={multilinePreview(text)} selected={0} />);
  expect(container.textContent).toContain(text.slice(0, 300));
  expect(container.querySelector("a")).toBeNull();
  await expandMessage();
  expect(named<HTMLAnchorElement>("a", text).href).toBe(text);
});

test("assistant Markdown preview keeps links and references inside a code span crossing the cutoff inert", async () => {
  const value = repositoryContext({ "pr.repo": "tools/demo" });
  const snippet = "https://example.com/in-code #321";
  const text = multilinePreview(`[guide](https://example.com/guide) #123 and \`\` ${snippet} ${"code tail ".repeat(80)}\`inside \`\` hidden prose`);
  await render(createElement(RepositoryLinks.Provider, { value }, createElement(ExpandableMarkdown, { text, selected: 0 })));
  const destinations = () => [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  const complete = ["https://example.com/guide", "https://github.com/tools/demo/issues/123"];
  expect(destinations()).toEqual(complete);
  expect(container.querySelector("code")?.textContent).toContain(snippet);
  expect(container.textContent).not.toContain("hidden prose");
  expect(container.querySelector("code")?.textContent?.length).toBeLessThan(300);
  await expandMessage();
  expect(destinations()).toEqual(complete);
  expect(container.querySelector("code")?.textContent).toContain(snippet);
  expect(container.textContent).toContain("hidden prose");
});

test("assistant Markdown preview does not treat unmatched or escaped backticks as code", async () => {
  const value = repositoryContext({ "pr.repo": "tools/demo" });
  const text = multilinePreview(`\\\` escaped and \`\` unmatched https://example.com/prose #321 ${"prose ".repeat(120)}`);
  await render(createElement(RepositoryLinks.Provider, { value }, createElement(ExpandableMarkdown, { text, selected: 0 })));
  expect(container.querySelectorAll("code")).toHaveLength(0);
  expect(named<HTMLAnchorElement>("a", "https://example.com/prose").href).toBe("https://example.com/prose");
  expect(named<HTMLAnchorElement>("a", "#321").href).toBe("https://github.com/tools/demo/issues/321");
});

test("assistant Markdown preview keeps links after an unmatched backtick in a finished paragraph", async () => {
  const value = repositoryContext({ "pr.repo": "tools/demo" });
  const text = multilinePreview(`An unmatched \` before https://example.com/prose and #321.\n\n${"hidden prose ".repeat(180)}\``);
  await render(createElement(RepositoryLinks.Provider, { value }, createElement(ExpandableMarkdown, { text, selected: 0 })));
  const destinations = () => [...container.querySelectorAll("a")].map((a) => a.href);
  const links = ["https://example.com/prose", "https://github.com/tools/demo/issues/321"];
  expect(destinations()).toEqual(links);
  expect(container.querySelectorAll("code")).toHaveLength(0);
  expect(container.textContent).not.toContain("hidden prose");
  await expandMessage();
  expect(destinations()).toEqual(links);
});

test("assistant Markdown previews bound parsing even when a huge hidden tail contains a code closer", async () => {
  const value = repositoryContext({ "pr.repo": "tools/demo" });
  const guide = "[guide](https://example.com/guide)";
  const snippet = "https://example.com/uncertain #321";
  const tail = "word **bold** https://example.com/hidden ".repeat(15000);
  const visible = " visible".repeat(40);
  const closed = multilinePreview(`${guide} \`closed\` ${snippet}${visible}\n${tail}`);
  const unresolved = multilinePreview(`${guide} \` ${snippet}${visible}\n${tail}\``);
  const started = performance.now();
  await render(createElement(RepositoryLinks.Provider, { value },
    createElement(ExpandableMarkdown, { text: closed, selected: 0 }),
    createElement(ExpandableMarkdown, { text: unresolved, selected: 0 }),
  ));
  expect(performance.now() - started).toBeLessThan(250);
  const destinations = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  expect(destinations).toEqual([
    "https://example.com/guide", "https://example.com/uncertain", "https://github.com/tools/demo/issues/321",
    "https://example.com/guide",
  ]);
  expect([...container.querySelectorAll("code")].map((node) => node.textContent?.slice(0, snippet.length))).toEqual(["closed", snippet]);
  expect(container.textContent?.length).toBeLessThan(650);
});

test("plain text retains complete links at both preview edges and restores omitted links", async () => {
  const head = "https://example.com/head";
  const hidden = "https://example.com/hidden";
  const tail = "https://example.com/tail";
  const text = `${"a\r\n".repeat(49)}${head}\r\n${hidden}\r\n${tail}${"\r\nz".repeat(49)}`;
  await render(<ExpandableText text={text} links />);
  const destinations = () => [...container.querySelectorAll("a")].map((anchor) => anchor.href);
  expect(destinations()).toEqual([head, tail]);
  await act(async () => named<HTMLButtonElement>("button", "...").click());
  expect(destinations()).toEqual([head, hidden, tail]);
});

test("Markdown keeps punctuation outside email autolinks after decoding text", async () => {
  await render(<Markdown text="Email &#40;first&#64;example.com&#41; and &#91;second&#64;example.com&#93;." />);
  expect([...container.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
    "mailto:first@example.com", "mailto:second@example.com",
  ]);
  expect(container.textContent).toBe("Email (first@example.com) and [second@example.com].");
});

test("blocked Markdown destinations never get hrefs and explain themselves on activation", async () => {
  const text = [
    "[local](file:///tmp/notes) [session](openchamber://session/one) [relative](./docs.md) [other](#/settings) #12",
    "[run](javascript:alert%281%29) [bytes](data:text/html,test) ![bad](javascript:alert%281%29) ![file](file:///tmp/a)",
    "<a href=\"https://example.com\">raw link</a>",
  ].join("\n");
  await render(<Markdown text={text} />);
  expect([...container.querySelectorAll("[href], img[src]")].map((element) => element.getAttribute("href"))).toEqual(["https://example.com"]);
  expect(container.textContent).toContain("raw link</a>");
  expect(container.querySelectorAll("img")).toHaveLength(0);
  for (const [label, reason] of [
    ["local", "local file links"], ["session", "OpenChamber links"], ["relative", "relative links"],
    ["other", "relative links"], ["#12", "repository is unknown"], ["run", "missing or unsafe"], ["bytes", "missing or unsafe"],
  ]) {
    const button = named<HTMLButtonElement>("button", label ?? "");
    expect(button.type).toBe("button");
    button.focus();
    expect(document.activeElement).toBe(button);
    await act(async () => button.click());
    expect(container.querySelector("[aria-live=polite]")?.textContent).toContain(reason ?? "");
  }
  expect(window.location.hash).toBe("#/quests");
});

test("global log rows use only their own explicit repository metadata", async () => {
  await render(<>
    <LogLine entry={{ ts: 1, level: "info", msg: "review  #710\n  https://example.com/log.", fields: { repoUrl: "https://gitlab.com/team/project" } }} />
    <LogLine entry={{ ts: 2, level: "info", msg: "review #710", fields: { repo: "/tmp/project" } }} />
  </>);
  expect(named<HTMLAnchorElement>("a", "#710").href).toBe("https://gitlab.com/team/project/-/issues/710");
  expect(named<HTMLAnchorElement>("a", "https://example.com/log").parentElement?.textContent).toContain("review  #710\n  https://example.com/log.");
  await act(async () => named<HTMLButtonElement>("button", "#710").click());
  expect(container.querySelector("[aria-live=polite]")?.textContent).toContain("repository is unknown");
});
