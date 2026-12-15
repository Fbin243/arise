import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatBubble, clockLabel, fullDateLabel } from "./ChatBubble";

const window = new Window({ url: "http://chat-bubble.test" });
const written: string[] = [];
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, HTMLElement: window.HTMLElement, MouseEvent: window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
previous.set("navigator", Object.getOwnPropertyDescriptor(globalThis, "navigator"));
Object.defineProperty(globalThis, "navigator", {
  value: { clipboard: { writeText: async (text: string) => { written.push(text); } } }, configurable: true, writable: true,
});
const { createRoot } = await import("react-dom/client");
afterAll(async () => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

const at = new Date(2026, 0, 5, 10, 10).getTime();

test("user and agent bubbles show a time with the full date as tooltip", () => {
  for (const side of ["user", "agent"] as const) {
    const html = renderToStaticMarkup(<ChatBubble side={side} author="x" at={at} copyText="hi">hi</ChatBubble>);
    expect(html).toContain(`>${clockLabel(at)}</time>`);
    expect(html).toContain(`title="${fullDateLabel(at)}"`);
    expect(html).toContain('aria-label="Copy message"');
  }
  expect(clockLabel(at)).toMatch(/10:10/);
});

test("bubbles without a time or text render no meta row, and errors and system stay plain", () => {
  expect(renderToStaticMarkup(<ChatBubble side="user" author="x">hi</ChatBubble>)).not.toContain("<time");
  expect(renderToStaticMarkup(<ChatBubble side="error" author="x" at={at} copyText="e">e</ChatBubble>)).not.toContain("<time");
  expect(renderToStaticMarkup(<ChatBubble side="system" author="x" at={at} copyText="s">s</ChatBubble>)).not.toContain("<time");
  expect(renderToStaticMarkup(<ChatBubble side="agent" author="x" at={at} copyText="">s</ChatBubble>)).not.toContain("Copy message");
});

test("the copy button copies the message text for both roles", async () => {
  const host = document.createElement("ul");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<>
      <ChatBubble side="user" author="You" at={at} copyText="from user">a</ChatBubble>
      <ChatBubble side="agent" author="bot" at={at} copyText="from agent">b</ChatBubble>
    </>);
  });
  const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-label="Copy message"]'));
  expect(buttons).toHaveLength(2);
  for (const button of buttons) {
    await act(async () => { button.click(); });
  }
  expect(written).toEqual(["from user", "from agent"]);
  expect(host.querySelectorAll('button[aria-label="Copied"]')).toHaveLength(2);
  await act(async () => { root.unmount(); });
});
