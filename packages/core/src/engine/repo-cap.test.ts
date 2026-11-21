import { expect, test } from "bun:test";
import { makeFakePorts } from "../__tests__/fakes.js";
import { parseConfig } from "../config.js";
import { ChannelRegistry } from "./channels.js";
import { Lifecycle } from "../lifecycle.js";
import { StepSchema } from "../registry/schemas/pipeline.js";
import { Store } from "../store/index.js";
import type { EngineDeps } from "./deps.js";
import { noRepoCap, repoCap, shellCap, switchRepo } from "./repo-cap.js";
import { StepRuns } from "./step-runs.js";

function rig(repoId: string | null, extra: Partial<EngineDeps> = {}) {
  const store = new Store();
  const life = new Lifecycle(store);
  const fake = makeFakePorts();
  const questId = life.createQuest(repoId === "repo" ? store.repos.add("/repo", "repo") : null, "do it", "p");
  const d = { store, life, config: parseConfig(""), ports: fake.ports, home: "/home", ...extra } as unknown as EngineDeps;
  const scope = {
    d,
    questId,
    step: StepSchema.parse({ id: "a", uses: "agent" }),
    input: undefined,
    entering: true,
    run: new StepRuns().begin(questId, "a"),
    source: "quest:q",
  };
  return { store, life, fake, questId, d, scope };
}

test("repo and shell capabilities use the quest working directory", async () => {
  const t = rig("repo");
  t.life.setWorkspace(t.questId, "/wt", { ref: "arise/q" });
  const repo = repoCap(t.scope);
  expect(repo.available()).toBe(true);
  expect(repo.dir()).toBe("/wt");
  expect(repo.path()).toBe("/repo");
  expect(repo.base()).toBe("main");
  expect(await repo.save("msg")).toBe(true);
  expect(await repo.diff()).toBe("diff");
  expect(await repo.headSha()).toBe("sha1");
  expect(await repo.ahead()).toBe(1);
  expect((await shellCap(t.scope).run([{ name: "t", run: "true", serial: true }])).ok).toBe(true);
  expect(t.fake.calls).toContain("ws:commit");
});

test("publishing marks the quest published and blocks on a conflict", async () => {
  const ok = rig("repo");
  ok.life.setWorkspace(ok.questId, "/wt", { ref: "arise/q" });
  expect(await repoCap(ok.scope).publish()).toBe(true);
  expect(ok.store.quests.must(ok.questId).published).toBe(1);
  expect(ok.fake.calls).toEqual(expect.arrayContaining(["ws:rebase", "ws:push"]));

  const conflict = rig("repo", { channelSet: new ChannelRegistry(), pipelines: new Map() } as unknown as Partial<EngineDeps>);
  conflict.life.setWorkspace(conflict.questId, "/wt", { ref: "arise/q" });
  conflict.d.ports.repo = { ...conflict.fake.ports.repo, publish: async () => ({ ok: false }) };
  expect(await repoCap(conflict.scope).publish()).toBe(false);
  expect(conflict.store.quests.must(conflict.questId).needs_human).toBe(1);
  expect(conflict.store.quests.must(conflict.questId).published).toBe(0);
});

test("a quest without a repository gets a null object capability", async () => {
  const t = rig(null);
  const repo = repoCap(t.scope);
  expect(repo.available()).toBe(false);
  expect(await repo.save("msg")).toBe(false);
  expect(await repo.diff()).toBe("");
  expect(() => repo.dir()).toThrow("no repository");
  expect(() => repo.path()).toThrow("no repository");
  expect(() => repo.base()).toThrow("no repository");
  await expect(repo.publish()).rejects.toThrow("no repository");
  await expect(repo.headSha()).rejects.toThrow("no repository");
  await expect(repo.ahead()).rejects.toThrow("no repository");
  expect(noRepoCap().available()).toBe(false);
  expect(t.fake.calls).toEqual([]);
});

test("switching repository opens a new working directory and releases the old one", async () => {
  const opened: string[] = [];
  const released: string[] = [];
  const t = rig("repo");
  const other = t.store.repos.add("/other", "other");
  t.d.useRepo = async () => other;
  t.d.ports.repo = {
    ...t.fake.ports.repo,
    open: async (input) => {
      opened.push(input.repoPath);
      return { dir: "/wt2", ref: "arise/x" };
    },
    release: async (dir) => {
      released.push(dir);
      return { removed: true };
    },
  };
  t.life.setWorkspace(t.questId, "/wt", { ref: "arise/q" });
  await switchRepo(t.scope, "/other");
  expect(opened).toEqual(["/other"]);
  expect(released).toEqual(["/wt"]);
  expect(t.store.quests.must(t.questId)).toMatchObject({ repo_id: other, workdir: "/wt2", ref: "arise/x" });
  expect(t.store.labels.all(t.questId)).toEqual({ repo: "other" });
  await switchRepo(t.scope, "/other");
  expect(opened).toEqual(["/other"]);
  await expect(switchRepo(rig("repo").scope, "/x")).rejects.toThrow("cannot switch");
});

test("a quest attaching a repository later gets a working directory and a repo label", async () => {
  const t = rig(null);
  const id = t.store.repos.add("/late", "late");
  t.d.useRepo = async () => id;
  await switchRepo(t.scope, "/late");
  expect(t.store.quests.must(t.questId)).toMatchObject({ repo_id: id, workdir: "/tmp/fake-worktree" });
  expect(t.store.labels.all(t.questId)).toEqual({ repo: "late" });
});
