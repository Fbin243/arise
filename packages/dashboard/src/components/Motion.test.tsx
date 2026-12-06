import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useRef, useState, type ReactNode } from "react";
import { motionReduced } from "../motion";
import { Presence, usePresenceState } from "./Presence";
import { Reveal } from "./Reveal";
import { Collapse, Spin, Swap } from "./Motion";
import { ConfirmDialog } from "./ConfirmDialog";
import { Drawer } from "./Drawer";
import { createPortal } from "react-dom";

const window = new Window({ url: "http://motion.test" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement,
  Event: window.Event, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(async () => {
  await act(async () => cleanup());
  document.documentElement.removeAttribute("data-motion");
});
afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function mount(node: ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); container.remove(); };
  const render = async (next: ReactNode) => { await act(async () => root.render(next)); };
  await render(node);
  return { container, render };
}

async function wait(ms: number) {
  await act(async () => { await Bun.sleep(ms); });
}

function Box({ label = "kept" }: { label?: string }) {
  const state = usePresenceState();
  return <div data-state={state}><input defaultValue={label} /></div>;
}

test("presence retains the last children for exit, cancels stale removal on reopen and then unmounts", async () => {
  const view = await mount(<Presence show><Box /></Presence>);
  const input = view.container.querySelector("input");
  await view.render(<Presence show={false}>{null}</Presence>);
  expect(view.container.querySelector("[data-state]")?.getAttribute("data-state")).toBe("closed");
  expect(view.container.querySelector("input") === input).toBe(true);
  await wait(40);
  await view.render(<Presence show><Box label="reopened" /></Presence>);
  await wait(180);
  expect(view.container.querySelector("input") === input).toBe(true);
  expect(view.container.querySelector("[data-state]")?.getAttribute("data-state")).toBe("open");
  await view.render(<Presence show={false}>{null}</Presence>);
  await wait(180);
  expect(view.container.childElementCount).toBe(0);
});

test("presence starts absent, supports custom duration and skips lingering with reduced motion", async () => {
  const view = await mount(<Presence show={false} duration={30}><Box /></Presence>);
  expect(view.container.childElementCount).toBe(0);
  await view.render(<Presence show duration={30}><Box /></Presence>);
  await view.render(<Presence show={false} duration={30}><Box /></Presence>);
  await wait(50);
  expect(view.container.childElementCount).toBe(0);
  document.documentElement.setAttribute("data-motion", "reduce");
  expect(motionReduced()).toBe(true);
  await view.render(<Presence show><Box /></Presence>);
  await view.render(<Presence show={false}><Box /></Presence>);
  expect(view.container.childElementCount).toBe(0);
  document.documentElement.setAttribute("data-motion", "full");
  expect(motionReduced()).toBe(false);
  document.documentElement.removeAttribute("data-motion");
  expect(motionReduced()).toBe(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
});

test("fast loading never flashes a fallback or animates cached content", async () => {
  const view = await mount(<Reveal loading fallback={<p>Loading</p>}><p>Ready</p></Reveal>);
  expect(view.container.querySelector("[data-loading-placeholder]")?.className).toBe("invisible");
  expect(view.container.firstElementChild?.className).toContain("min-h-24");
  await view.render(<Reveal loading={false} fallback={<p>Loading</p>}><p>Ready</p></Reveal>);
  await wait(180);
  expect(view.container.textContent).toBe("Ready");
  expect(view.container.querySelector(".motion-fade")).toBeNull();
  expect(view.container.querySelector("[aria-busy]")?.getAttribute("aria-busy")).toBe("false");
});

test("slow loading delays fallback 150ms and reveals once, preserving content and nodes during refetch", async () => {
  const view = await mount(<Reveal loading fallback={<p>Loading</p>}><input defaultValue="Ready" /></Reveal>);
  await wait(80);
  expect(view.container.querySelector("[data-loading-placeholder]")?.getAttribute("aria-hidden")).toBe("true");
  await wait(100);
  expect(view.container.textContent).toBe("Loading");
  expect(view.container.querySelector("[data-loading-placeholder]")?.getAttribute("aria-hidden")).toBe("false");
  await view.render(<Reveal loading={false} fallback={<p>Loading</p>}><input defaultValue="Ready" /></Reveal>);
  const content = view.container.querySelector(".motion-fade");
  const input = view.container.querySelector("input");
  expect(content !== null).toBe(true);
  await view.render(<Reveal loading fallback={<p>Loading</p>}>{null}</Reveal>);
  await wait(180);
  expect(view.container.querySelector("input") === input).toBe(true);
  expect(view.container.textContent).not.toContain("Loading");
  await view.render(<Reveal loading={false} fallback={<p>Loading</p>}><input defaultValue="Updated" /></Reveal>);
  expect(view.container.querySelector(".motion-fade") === content).toBe(true);
  expect(view.container.querySelector("input") === input).toBe(true);
});

test("status swaps keep their container, collapse inherits exit state and refresh completes a turn", async () => {
  const view = await mount(<Presence show><Collapse><Swap value="Online" /><Spin active><svg /></Spin></Collapse></Presence>);
  expect(view.container.querySelector(".motion-swap")).toBeNull();
  await view.render(<Presence show><Collapse><Swap value="Halted" /><Spin active={false}><svg /></Spin></Collapse></Presence>);
  expect(view.container.querySelector(".motion-swap")?.textContent).toBe("Halted");
  const spin = view.container.querySelector(".motion-spin");
  expect(spin?.getAttribute("data-spinning")).toBe("true");
  await act(async () => { spin?.dispatchEvent(new Event("animationiteration", { bubbles: true })); });
  expect(spin?.getAttribute("data-spinning")).toBe("false");
  await view.render(<Presence show={false}>{null}</Presence>);
  expect(view.container.querySelector(".motion-collapse")?.getAttribute("data-state")).toBe("closed");
});

test("refresh fallback stops without animation events and an active refresh can restart", async () => {
  const view = await mount(<Spin active><svg /></Spin>);
  await view.render(<Spin active={false}><svg /></Spin>);
  await wait(880);
  expect(view.container.firstElementChild?.getAttribute("data-spinning")).toBe("false");
  await view.render(<Spin active><svg /></Spin>);
  expect(view.container.firstElementChild?.getAttribute("data-spinning")).toBe("true");
});

function Dialogs() {
  const [parent, setParent] = useState(true);
  const [child, setChild] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return <Presence show={parent}>
    <ConfirmDialog title="Parent" confirmLabel="Accept" onConfirm={() => setParent(false)} onCancel={() => setParent(false)}>
      <button type="button" onClick={() => setChild(true)}>Open child</button>
      <Presence show={child}>{createPortal(
        <ConfirmDialog title="Child" confirmLabel="Accept" initialFocus={input} onConfirm={() => setChild(false)} onCancel={() => setChild(false)}>
          <input ref={input} aria-label="Child input" />
        </ConfirmDialog>, document.body,
      )}</Presence>
    </ConfirmDialog>
  </Presence>;
}

test("nested native dialogs dismiss only the top layer and restore focus inside the parent", async () => {
  const view = await mount(<Dialogs />);
  const opener = view.container.querySelector("button");
  opener?.focus();
  await act(async () => opener?.click());
  const child = document.querySelector("dialog[aria-label=Child]");
  expect(child?.hasAttribute("open")).toBe(true);
  expect(document.activeElement).toBe(child?.querySelector("input") ?? null);
  await act(async () => child?.dispatchEvent(new KeyboardEvent("keydown", { key: "c", metaKey: true, bubbles: true })));
  expect(child?.getAttribute("data-state")).toBe("open");
  await act(async () => child?.dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true, cancelable: true })));
  expect(child?.getAttribute("data-state")).toBe("closed");
  expect(child?.hasAttribute("open")).toBe(false);
  expect(child?.hasAttribute("inert")).toBe(true);
  expect(view.container.querySelector("dialog[aria-label=Parent]")?.hasAttribute("open")).toBe(true);
  expect(document.activeElement).toBe(opener);
  await wait(180);
  expect(document.querySelector("dialog[aria-label=Child]")).toBeNull();
  expect(document.activeElement).toBe(opener);
});

test("native cancellation allows the same dialog to reopen during its retained exit", async () => {
  const view = await mount(<Dialogs />);
  const opener = view.container.querySelector("button");
  opener?.focus();
  await act(async () => opener?.click());
  const child = document.querySelector("dialog[aria-label=Child]");
  const cancel = new Event("cancel", { cancelable: true });
  await act(async () => child?.dispatchEvent(cancel));
  expect(cancel.defaultPrevented).toBe(true);
  expect(child?.hasAttribute("open")).toBe(false);
  expect(document.querySelector("dialog[aria-label=Child]")).toBe(child);
  expect(document.activeElement).toBe(opener);

  await act(async () => opener?.click());
  await wait(180);
  expect(document.querySelector("dialog[aria-label=Child]")).toBe(child);
  expect(child?.hasAttribute("open")).toBe(true);
  expect(document.activeElement).toBe(child?.querySelector("input") ?? null);
  expect(view.container.querySelector("dialog[aria-label=Parent]")?.getAttribute("data-state")).toBe("open");
});

test("drawer outside dismissal keeps exit content inert until removal", async () => {
  function Example() {
    const [open, setOpen] = useState(true);
    return <Presence show={open}><Drawer label="Viewer" className="panel" onClose={() => setOpen(false)}><button type="button">Inside</button></Drawer></Presence>;
  }
  const view = await mount(<Example />);
  const event = new Event("pointerdown", { bubbles: true });
  Object.defineProperty(event, "button", { value: 0 });
  await act(async () => document.body.dispatchEvent(event));
  expect(view.container.querySelector("aside")?.getAttribute("data-state")).toBe("closed");
  expect(view.container.querySelector("aside")?.hasAttribute("inert")).toBe(true);
  await wait(180);
  expect(view.container.childElementCount).toBe(0);
});
