import { expect, test } from "bun:test";
import { Store } from "../store/index.js";
import { WatchService } from "../watch/service.js";
import { bindWaitWatch, waitKey } from "./wait-watch.js";

test("ensure creates a quest-bound watch and drop stops it", () => {
  const store = new Store();
  const svc = new WatchService(store, {
    execute: async () => ({ detail: "ok", events: 0, state: undefined, done: false, silent: true }),
    active: () => true,
    now: () => 1000,
  });
  const bind = bindWaitWatch({ store, watches: svc, now: () => 1000 });
  bind.ensure({ questId: "q", stepId: "w", every: "60s", watcher: "fx.look", with: { id: "A" } });
  const inst = store.watches.byKey(waitKey("q", "w"));
  expect(inst?.watcherId).toBe("fx.look");
  expect(inst?.status).toBe("active");
  expect(inst?.lastRunAt).toBe(1000);
  bind.drop("q", "w");
  expect(store.watches.byKey(waitKey("q", "w"))?.status).toBe("stopped");
  bind.ensure({ questId: "q", stepId: "w", every: "60s", watcher: "fx.next", with: { id: "B" } });
  expect(store.watches.byKey(waitKey("q", "w"))).toMatchObject({ watcherId: "fx.next", params: { id: "B" }, state: {}, status: "active" });
});
