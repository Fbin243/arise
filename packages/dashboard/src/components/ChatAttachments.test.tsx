import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { MessageFiles } from "./MessageFiles";
import { QuestChatComposer } from "./QuestChatComposer";

const window = new Window({ url: "http://chat-attachments.test" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement, Event: window.Event, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
})) {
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

interface Sent {
  text: string;
  files: string[];
  accept: () => void;
}

async function mount() {
  const sent: Sent[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QuestChatComposer label="Message Arise" enterSends compact canSend controlling={false} notice={null}
    control={() => undefined} send={(text, accept, files) => sent.push({ text, accept, files: files.map((file) => file.name) })} />));
  const form = () => {
    const node = host.querySelector("form");
    if (!node) throw new Error("Missing composer");
    return node;
  };
  const chips = () => [...host.querySelectorAll('[aria-label="Attached files"] li')].map((item) => item.querySelector("span")?.textContent);
  const attach = async (files: File[]) => {
    const input = host.querySelector<HTMLInputElement>("input[data-chat-file-input]");
    if (!input) throw new Error("Missing file input");
    Object.defineProperty(input, "files", { value: files, configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  const fire = async (type: string, transfer: { types: string[]; files: File[] }) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { ...transfer, dropEffect: "none" } });
    await act(async () => { form().dispatchEvent(event); });
  };
  const submit = async () => {
    await act(async () => { form().requestSubmit(); });
  };
  return { host, sent, chips, attach, fire, submit, form, close: async () => { await act(async () => root.unmount()); host.remove(); } };
}

test("picked files show as chips, can be removed and travel with an otherwise empty message", async () => {
  const t = await mount();
  try {
    expect(t.host.querySelector('button[aria-label="Attach files"]')).not.toBeNull();
    await t.attach([new File(["abc"], "notes.txt", { type: "text/plain" }), new File([new Uint8Array(4)], "shot.png", { type: "image/png" })]);
    expect(t.chips()).toEqual(["notes.txt", "shot.png"]);
    expect(t.host.querySelector('[aria-label="Attached files"] img')).not.toBeNull();
    const remove = t.host.querySelector<HTMLButtonElement>('button[aria-label="Remove notes.txt"]');
    await act(async () => { remove?.click(); });
    expect(t.chips()).toEqual(["shot.png"]);
    await t.submit();
    expect(t.sent.map(({ text, files }) => ({ text, files }))).toEqual([{ text: "", files: ["shot.png"] }]);
    expect(t.chips()).toEqual(["shot.png"]);
    await act(async () => { t.sent[0]?.accept(); });
    expect(t.chips()).toEqual([]);
  } finally {
    await t.close();
  }
});

test("Enter sends pending files without text", async () => {
  const t = await mount();
  try {
    const area = t.host.querySelector("textarea");
    await act(async () => { area?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(t.sent).toEqual([]);
    await t.attach([new File(["abc"], "notes.txt", { type: "text/plain" })]);
    await act(async () => { area?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(t.sent.map(({ text, files }) => ({ text, files }))).toEqual([{ text: "", files: ["notes.txt"] }]);
  } finally {
    await t.close();
  }
});

test("oversized files are refused with a visible error", async () => {
  const t = await mount();
  try {
    await t.attach([new File([new Uint8Array(10 * 1024 * 1024 + 1)], "huge.bin")]);
    expect(t.chips()).toEqual([]);
    expect(t.host.querySelector('[role="alert"]')?.textContent).toBe("huge.bin is larger than 10 MB.");
    await t.submit();
    expect(t.sent).toEqual([]);
  } finally {
    await t.close();
  }
});

test("dragging files over the composer shows a drop overlay and dropping attaches them", async () => {
  const t = await mount();
  try {
    const file = new File(["x"], "drop.txt", { type: "text/plain" });
    await t.fire("dragenter", { types: ["Files"], files: [] });
    expect(t.host.textContent).toContain("Drop files to attach");
    await t.fire("dragleave", { types: ["Files"], files: [] });
    expect(t.host.textContent).not.toContain("Drop files to attach");
    await t.fire("dragenter", { types: ["text/plain"], files: [] });
    expect(t.host.textContent).not.toContain("Drop files to attach");
    await t.fire("dragenter", { types: ["Files"], files: [] });
    await t.fire("dragover", { types: ["Files"], files: [] });
    await t.fire("drop", { types: ["Files"], files: [file] });
    expect(t.host.textContent).not.toContain("Drop files to attach");
    expect(t.chips()).toEqual(["drop.txt"]);
  } finally {
    await t.close();
  }
});

test("pasting an image attaches it", async () => {
  const t = await mount();
  try {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files: [new File(["x"], "image.png", { type: "image/png" })] } });
    const area = t.host.querySelector("textarea");
    await act(async () => { area?.dispatchEvent(event); });
    expect(t.chips()).toEqual(["image.png"]);
    expect(event.defaultPrevented).toBe(true);
    const plain = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(plain, "clipboardData", { value: { files: [] } });
    await act(async () => { area?.dispatchEvent(plain); });
    expect(plain.defaultPrevented).toBe(false);
  } finally {
    await t.close();
  }
});

test("sent messages show image thumbnails and download links for other files", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<MessageFiles chatId="c1" files={[
      { id: "f1", name: "shot.png", mime: "image/png", size: 10 },
      { id: "f2", name: "notes.txt", mime: "text/plain", size: 2048 },
    ]} />));
    expect(host.querySelector("img")?.getAttribute("src")).toBe("/api/chats/c1/files/f1");
    const link = host.querySelector<HTMLAnchorElement>("a[download]");
    expect(link?.getAttribute("href")).toBe("/api/chats/c1/files/f2");
    expect(link?.textContent).toBe("notes.txt2 KB");
    await act(async () => root.render(<MessageFiles chatId="c1" files={[]} />));
    expect(host.innerHTML).toBe("");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
