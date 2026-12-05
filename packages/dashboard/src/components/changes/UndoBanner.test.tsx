import { afterAll, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { http, setHttpClient } from "../../api";
import { UndoBanner } from "./UndoBanner";

const window = new Window({ url: "http://undo.test" });
const saved = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");

afterAll(async () => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  await window.happyDOM.close();
});

async function settleUntil(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !ready(); i++) {
    await act(async () => { await Bun.sleep(10); });
  }
}

test("shows the checkout conflict and lets the user retry the same restore point", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  const previousHttp = http();
  const message = "Switch back to the original worktree and branch (or detached commit), then retry Undo.";
  const restored = { snapshot: "01700000000000-12345678", paths: ["draft.txt"] };
  const attempts: unknown[] = [];
  const retryResponse = Promise.withResolvers<void>();
  let dismissed = 0;
  setHttpClient(createApiClient("http://undo.test", async (input, init) => {
    const request = new Request(input, init);
    attempts.push(await request.json());
    if (attempts.length === 1) return Response.json({ conflict: true, error: message }, { status: 409 });
    await retryResponse.promise;
    return Response.json({ ok: true, snapshot: { id: restored.snapshot, at: 1_700_000_000_000, paths: restored.paths } });
  }));
  const undoButton = () => host.querySelector<HTMLButtonElement>("button");
  const clickUndo = async () => {
    expect(undoButton()?.disabled).toBe(false);
    await act(async () => { undoButton()?.click(); });
  };
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <UndoBanner questId="quest" restored={restored} onDismiss={() => { dismissed++; }} />
      </QueryClientProvider>,
    ));
    await clickUndo();
    await settleUntil(() => host.textContent?.includes(message) === true);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(message);
    expect(dismissed).toBe(0);
    await clickUndo();
    await settleUntil(() => undoButton()?.disabled === true);
    expect(undoButton()?.disabled).toBe(true);
    retryResponse.resolve();
    await settleUntil(() => undoButton()?.disabled === false);
    expect(undoButton()?.disabled).toBe(false);
    expect(attempts).toEqual(Array.from({ length: 2 }, () => ({ snapshot: restored.snapshot, notify: true })));
    expect(dismissed).toBe(1);
  } finally {
    retryResponse.resolve();
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    setHttpClient(previousHttp);
  }
});
