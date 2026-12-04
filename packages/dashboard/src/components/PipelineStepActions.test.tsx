import { expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { act } from "react";
import { setHttpClient } from "../api";
import { PipelinesPage } from "../pages/RegistryPages";
import { registryTestDom } from "./registry-test-dom";

const { window, mount, render } = await registryTestDom();
const original = "description: saved\nsteps:\n  - id: prep\n    uses: event.emit\n  # keep this comment\n  - id: finish\n    uses: event.emit\n    needs: [prep]\n";
const edited = original.replace("description: saved", "description: unsaved").replace("    needs: [prep]", "    needs: [prep] # reviewed");
const deleted = edited.replace("  - id: prep\n    uses: event.emit\n", "");
const repaired = deleted.replace("    needs: [prep] # reviewed", "    needs: [] # reviewed");
const nodes = ["prep", "finish"].map((id) => ({ id, kind: "event.emit", stage: "", bot: null, waits: [] }));
const detail = (raw: string) => ({ id: "pipe", source: "user", origin: null, enabled: true, path: "/pipe.yaml",
  value: {}, doc: null, files: { "/pipe.yaml": raw }, problems: [], warnings: [] });

function element<T extends Element>(container: ParentNode, selector: string) {
  const node = container.querySelector<T>(selector);
  if (!node) throw new Error(`Missing ${selector}`);
  return node;
}

function button(container: ParentNode, name: string) {
  const node = Array.from(container.querySelectorAll("button")).find((item) => (item.getAttribute("aria-label") ?? item.textContent) === name);
  if (!node) throw new Error(`Missing button: ${name}`);
  return node;
}

async function click(node: HTMLButtonElement) {
  await act(async () => {
    node.focus();
    node.click();
  });
}

async function type(area: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function until(assertion: () => void) {
  for (let retry = 0; retry < 20; retry++) {
    try {
      assertion();
      return;
    } catch {
      await act(async () => { await Bun.sleep(20); });
    }
  }
  assertion();
}

async function openStepDialog(container: ParentNode, action: string, title: string) {
  await click(button(container, action));
  const selector = `dialog[open][aria-label="${title}"]`;
  await until(() => expect(container.querySelector(selector)).not.toBeNull());
  return element<HTMLDialogElement>(container, selector);
}

function mockPipeline() {
  let raw = original;
  let failSave = true;
  const writes: unknown[] = [];
  const graphReads: string[] = [];
  setHttpClient(createApiClient("http://registry.test", async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (init?.method === "PUT") {
      const payload = JSON.parse(String(init.body));
      writes.push(payload);
      if (failSave) {
        failSave = false;
        return Response.json({ error: "Save rejected" }, { status: 400 });
      }
      raw = payload.raw;
      return Response.json({ id: "pipe", scope: "user", reloadProblems: [], entry: detail(raw) });
    }
    if (path === "/api/pipelines/pipe/test") {
      graphReads.push(raw);
      const hasPrep = raw.includes("id: prep");
      return Response.json({ ok: true, problems: [], nodes: hasPrep ? nodes : nodes.slice(1),
        edges: hasPrep ? [{ from: "prep", to: "finish", kind: "needs" }] : [] });
    }
    if (path === "/api/pipelines/pipe") return Response.json(detail(raw));
    if (path === "/api/repos") return Response.json([]);
    return Response.json({ items: [] });
  }));
  return { writes, graphReads };
}

test("pipeline step selection, editing and deletion are separate from focusing and saving full YAML", async () => {
  const { writes, graphReads } = mockPipeline();
  const container = await render(<PipelinesPage route={{ tab: "pipelines", id: "pipe" }} />);
  await until(() => expect(container.querySelector('[data-node="finish"] button')).not.toBeNull());
  const finish = element<HTMLButtonElement>(container, '[data-node="finish"] button');
  const raw = element<HTMLTextAreaElement>(container, "textarea");
  await click(finish);
  expect(finish.getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement === finish).toBe(true);
  expect(container.querySelector("dialog[open]")).toBeNull();
  const pencil = button(container, "Edit pipeline YAML");
  expect(pencil.previousElementSibling === button(container, "100%")).toBe(true);
  await click(pencil);
  expect(document.activeElement === raw).toBe(true);
  expect(raw.selectionStart).toBe(raw.selectionEnd);
  expect(raw.value).toBe(original);
  await type(raw, original.replace("description: saved", "description: unsaved"));
  const edit = button(container, "Edit step finish");
  expect(finish.contains(edit)).toBe(false);
  const dialog = await openStepDialog(container, "Edit step finish", "Edit step finish");
  const area = element<HTMLTextAreaElement>(dialog, "textarea");
  expect(document.activeElement === area).toBe(true);
  expect(area.value).toBe("  - id: finish\n    uses: event.emit\n    needs: [prep]\n");
  await type(area, "broken: [");
  await click(button(dialog, "Apply"));
  expect(dialog.textContent).toContain("valid YAML");
  await click(button(dialog, "Cancel"));
  expect(raw.value).not.toContain("broken");
  const reopened = await openStepDialog(container, "Edit step finish", "Edit step finish");
  const step = element<HTMLTextAreaElement>(reopened, "textarea");
  await type(step, step.value.replace("needs: [prep]", "needs: [prep] # reviewed"));
  expect(graphReads).toEqual([original]);
  await click(button(reopened, "Apply"));
  expect(document.activeElement === raw).toBe(false);
  expect(raw.value).toBe(edited);
  const prep = element<HTMLButtonElement>(container, '[data-node="prep"] button');
  await click(prep);
  const cancelDelete = await openStepDialog(container, "Delete step prep", "Delete step prep?");
  await click(button(cancelDelete, "Cancel"));
  expect(raw.value).toBe(edited);
  const confirmDelete = await openStepDialog(container, "Delete step prep", "Delete step prep?");
  await click(button(confirmDelete, "Delete step"));
  expect(raw.value).toBe(deleted);
  expect(prep.getAttribute("aria-pressed")).toBe("false");
  expect(prep.isConnected).toBe(true);
  expect(writes).toEqual([]);
  const save = button(container, "Save");
  await click(save);
  await until(() => expect(container.querySelector('[role="status"]')?.textContent).toContain("Save failed."));
  expect(prep.isConnected).toBe(true);
  expect(raw.value).toBe(deleted);
  expect(graphReads).toEqual([original]);
  await type(raw, repaired);
  await click(save);
  await until(() => expect(prep.isConnected).toBe(false));
  expect(writes).toEqual([{ raw: deleted }, { raw: repaired }]);
  expect(graphReads).toEqual([original, repaired]);
});

test("the step editor rejects a stale edit when a pristine draft adopts a new saved version", async () => {
  const { writes } = mockPipeline();
  const { client, container } = await mount(<PipelinesPage route={{ tab: "pipelines", id: "pipe" }} />);
  await until(() => expect(container.querySelector('[data-node="finish"] button')).not.toBeNull());
  await click(button(container, "Select step finish"));
  const dialog = await openStepDialog(container, "Edit step finish", "Edit step finish");
  const area = element<HTMLTextAreaElement>(dialog, "textarea");
  await type(area, area.value.replace("needs: [prep]", "needs: []"));
  const newer = original.replace("needs: [prep]", "needs: [prep] # external update");
  const raw = element<HTMLTextAreaElement>(container, "fieldset > label textarea");
  await act(async () => { client.setQueryData(["registry", "get", "pipelines", "pipe", null], detail(newer)); });
  await until(() => expect(raw.value).toBe(newer));
  await click(button(dialog, "Apply"));
  expect(dialog.textContent).toContain("Step finish changed");
  expect(raw.value).toBe(newer);
  expect(writes).toEqual([]);
});
