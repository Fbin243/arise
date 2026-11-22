import { expect, test } from "bun:test";
import { JOB_CHILD_DONE, JOB_QUEST_CANCELLED } from "../jobs/kinds.js";
import { Store } from "../store/index.js";
import { callKind } from "../store/links.js";
import { CHILD_GRACE_MS, type FlowHost, type FlowRuntime, onChildDone, onQuestCancelled, onQuestStop } from "./flow-jobs.js";

function rig(compensates = true) {
  const store = new Store();
  for (const id of ["p", "c"]) store.quests.insert({ id, repoId: null, title: id, prompt: id, pipeline: "x", at: 1 });
  store.links.add("p", "c", callKind("s", "t"));
  const log: string[] = [];
  const state = { busy: false };
  const runtime: FlowRuntime = {
    dispatcher: {
      busy: () => state.busy,
      advance: (id) => {
        log.push(`advance ${id}`);
        return Promise.resolve();
      },
    },
    pipeline: {
      compensates: () => compensates,
      compensate: (id) => {
        log.push(`compensate ${id}`);
        return Promise.resolve();
      },
      dispose: (id) => {
        log.push(`dispose ${id}`);
        return Promise.resolve();
      },
    },
  };
  const host: FlowHost = {
    store,
    runtimeFor: (quest) => (quest === undefined ? undefined : runtime),
    stop: (id, reason) => {
      log.push(`stop ${id}: ${reason}`);
      return Promise.resolve();
    },
  };
  return { store, host, log, state };
}

test("advances a parent whose child finished, and retries later while the parent is busy", async () => {
  const t = rig();
  await onChildDone(t.host, { questId: "p" });
  expect(t.log).toEqual(["advance p"]);
  t.state.busy = true;
  await onChildDone(t.host, { questId: "p" });
  expect(t.log).toEqual(["advance p"]);
  expect(t.store.jobs.byDedupe("child-done:p")).toMatchObject({ kind: JOB_CHILD_DONE, payload: { questId: "p" } });
});

test("ignores a finished or unknown parent and malformed payloads", async () => {
  const t = rig();
  t.store.quests.patch("p", { completed: 1 });
  await onChildDone(t.host, { questId: "p" });
  await onChildDone(t.host, { questId: "ghost" });
  await onChildDone(t.host, {});
  await onQuestStop(t.host, {});
  expect(t.log).toEqual([]);
});

test("stops an active child once with the given reason and leaves finished quests alone", async () => {
  const t = rig();
  await onQuestStop(t.host, { questId: "c", reason: "parent left" });
  await onQuestStop(t.host, { questId: "c" });
  t.store.quests.patch("c", { terminated: 1 });
  await onQuestStop(t.host, { questId: "c", reason: "again" });
  expect(t.log).toEqual(["stop c: parent left", "stop c: stopped by its parent"]);
});

test("compensates after the children stopped, waiting for them until the grace period ends", async () => {
  const t = rig();
  t.store.quests.patch("p", { terminated: 1 });
  await onQuestCancelled(t.host, { questId: "p" }, 1000);
  expect(t.log).toEqual([]);
  expect(t.store.jobs.byDedupe("cancelled:p")).toMatchObject({ kind: JOB_QUEST_CANCELLED, payload: { questId: "p", since: 1000 } });
  await onQuestCancelled(t.host, { questId: "p", since: 1000 }, 1000 + CHILD_GRACE_MS);
  expect(t.log).toEqual(["compensate p", "dispose p"]);
});

test("compensates straight away when no child is active, and never for completed quests or pipelines without compensation", async () => {
  const t = rig();
  t.store.quests.patch("c", { terminated: 1 });
  await onQuestCancelled(t.host, { questId: "p" });
  expect(t.log).toEqual(["compensate p", "dispose p"]);
  const done = rig();
  done.store.quests.patch("p", { completed: 1 });
  await onQuestCancelled(done.host, { questId: "p" });
  const plain = rig(false);
  await onQuestCancelled(plain.host, { questId: "p" });
  await onQuestCancelled(plain.host, {});
  expect([...done.log, ...plain.log]).toEqual([]);
});
