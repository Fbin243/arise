import { afterEach, expect, test } from "bun:test";
import { act, useRef } from "react";
import { getSettings, resetSettings, useSettings } from "../settings-store";
import { registryTestDom } from "./registry-test-dom";
import { SidebarResizeHandle } from "./SidebarResizeHandle";

const { window, render } = await registryTestDom();
afterEach(resetSettings);

function Fixture() {
  const shell = useRef<HTMLDivElement>(null);
  const { sidebarWidth } = useSettings();
  return <div ref={shell}><SidebarResizeHandle shell={shell} width={sidebarWidth} /></div>;
}

async function mount() {
  await render(<Fixture />);
  const handle = window.document.querySelector('[role="separator"]');
  const shell = handle?.parentElement;
  if (handle === null || !(shell instanceof window.HTMLElement)) throw new Error("Missing sidebar fixture");
  Object.defineProperties(handle, {
    setPointerCapture: { value: () => undefined },
    offsetWidth: { value: 10 },
  });
  return {
    preview: () => shell.style.getPropertyValue("--sidebar-preview-width"),
    value: () => handle.getAttribute("aria-valuenow"),
    pointer: async (type: string, clientX: number, pointerId = 1) => {
      await act(async () => {
        handle.dispatchEvent(new window.PointerEvent(type, { bubbles: true, clientX, pointerId }));
        if (type === "pointermove") await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      });
    },
    press: async (key: string) => {
      await act(async () => handle.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key })));
    },
  };
}

test("a canceled resize discards the preview and another pointer cannot change an active drag", async () => {
  const { pointer, preview, value } = await mount();
  await pointer("pointerdown", 220);
  await pointer("pointermove", 300, 2);
  expect(preview()).toBe("");
  await pointer("pointermove", 300);
  expect(preview()).toBe("300px");
  expect(value()).toBe("300");
  expect(getSettings().sidebarWidth).toBe(220);
  await pointer("pointercancel", 300);
  expect(preview()).toBe("");
  expect(value()).toBe("220");
});

test("releasing the pointer saves its final width and the separator accepts keyboard steps and bounds", async () => {
  const { pointer, press, preview, value } = await mount();
  await pointer("pointerdown", 220);
  await pointer("pointermove", 265);
  await pointer("pointerup", 280);
  expect(preview()).toBe("");
  expect(getSettings().sidebarWidth).toBe(280);
  await press("ArrowLeft");
  expect(value()).toBe("264");
  await press("ArrowRight");
  expect(value()).toBe("280");
  await press("Home");
  expect(value()).toBe("200");
  await press("End");
  expect(value()).toBe("320");
  await press("ArrowDown");
  expect(value()).toBe("320");
});
