import { expect, test } from "bun:test";
import { act } from "react";
import type { DagNodeInput } from "../dag";
import { DagView } from "./DagView";
import { Pager } from "./Pager";
import { registryTestDom } from "./registry-test-dom";

const { render } = await registryTestDom();

function namedButton(container: ParentNode, label: string) {
  const control = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!control) throw new Error(`Missing ${label} button`);
  return control;
}

function namedPage(container: ParentNode, label: string) {
  const control = container.querySelector<HTMLAnchorElement>(`a[aria-label="${label}"]`);
  if (!control) throw new Error(`Missing ${label} page link`);
  return control;
}

test("pager arrows use borderless actions beside unchanged numbered pages", async () => {
  const pages: number[] = [];
  const view = await render(<Pager label="Records" total={100} size={25} page={1} onPage={(n) => pages.push(n)} onSize={() => undefined} />);
  const previous = namedPage(view, "Previous page");
  const next = namedPage(view, "Next page");
  const current = namedPage(view, "Page 1");
  expect(previous.getAttribute("aria-disabled")).toBe("true");
  expect(next.classList.contains("icon-action")).toBe(true);
  expect(current.classList.contains("icon-action")).toBe(false);
  expect(current.classList.contains("border-accent!")).toBe(true);
  expect(current.getAttribute("aria-current")).toBe("page");
  expect(current.textContent).toBe("1");
  await act(async () => { next.click(); namedPage(view, "Page 3").click(); });
  expect(pages).toEqual([2, 3]);
});

test("selected graph node keeps its framed label and borderless edit and delete actions", async () => {
  const node: DagNodeInput = { id: "collect", kind: "task", stage: "plan", bot: null, waits: [] };
  const events: string[] = [];
  const view = await render(<DagView graph={{ nodes: [node], edges: [] }} selected={node.id}
    onSelect={(id) => events.push(`select:${id}`)} onEdit={(id) => events.push(`edit:${id}`)} onDelete={(id) => events.push(`delete:${id}`)} />);
  for (let attempt = 0; attempt < 60 && !view.querySelector("[data-graph-node-action]"); attempt++) {
    await act(async () => { await Bun.sleep(25); });
  }
  const card = namedButton(view, "Select step collect");
  expect(card.classList.contains("frame")).toBe(true);
  expect(card.getAttribute("aria-pressed")).toBe("true");
  expect(view.querySelector("section")?.classList.contains("border")).toBe(true);
  for (const verb of ["Edit", "Delete"]) {
    const control = namedButton(view, `${verb} step collect`);
    expect(control.classList.contains("icon-action")).toBe(true);
    expect(control.title).toBe(`${verb} step collect`);
    await act(async () => control.click());
    expect(document.activeElement).toBe(control);
  }
  expect(events).toEqual(["edit:collect", "delete:collect"]);
});
