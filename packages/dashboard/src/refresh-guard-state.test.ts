import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { blockedRefresh, RefreshGuard } from "./refresh-guard-state";

async function setup() {
  let reads = 0;
  const client = new QueryClient();
  const observer = new QueryObserver(client, { queryKey: ["entry"], queryFn: () => ++reads });
  const unsubscribe = observer.subscribe(() => undefined);
  await client.refetchQueries({ queryKey: ["entry"] });
  const query = client.getQueryCache().find({ queryKey: ["entry"] });
  if (!query) throw new Error("Missing query");
  const guard = new RefreshGuard(client);
  const detach = guard.attach(query);
  return { client, query, guard, reads: () => reads, stop: () => { detach(); unsubscribe(); client.clear(); } };
}

test("a deferred change reloads automatically once the editor loses focus", async () => {
  const { client, query, guard, reads, stop } = await setup();
  try {
    const before = reads();
    guard.focus(true);
    expect(blockedRefresh(client, query)).toBe(true);
    expect(guard.pending).toBe(true);
    guard.focus(false);
    expect(guard.pending).toBe(false);
    await Bun.sleep(10);
    expect(reads()).toBe(before + 1);
  } finally {
    stop();
  }
});

test("a dirty draft holds the change until it is clean and never discards it", async () => {
  const { client, query, guard, reads, stop } = await setup();
  const id = Symbol("draft");
  let discarded = 0;
  try {
    const before = reads();
    guard.edit(id, { dirty: true, saving: false, discard: () => { discarded++; } });
    expect(blockedRefresh(client, query)).toBe(true);
    guard.focus(false);
    guard.edit(id, { dirty: true, saving: true, discard: () => { discarded++; } });
    expect(guard.pending).toBe(true);
    expect(reads()).toBe(before);
    guard.edit(id, { dirty: false, saving: false, discard: () => { discarded++; } });
    expect(guard.pending).toBe(false);
    await Bun.sleep(10);
    expect(reads()).toBe(before + 1);
    expect(discarded).toBe(0);
  } finally {
    stop();
  }
});

test("a save conflict keeps the draft and waits for an explicit reload", async () => {
  const { client, query, guard, reads, stop } = await setup();
  const id = Symbol("conflict");
  try {
    const before = reads();
    guard.edit(id, { dirty: true, saving: false, discard: () => undefined, reloadRequired: true });
    expect(blockedRefresh(client, query)).toBe(true);
    guard.focus(false);
    expect(guard.pending).toBe(true);
    expect(guard.reloadRequired).toBe(true);
    expect(reads()).toBe(before);
  } finally {
    stop();
  }
});
