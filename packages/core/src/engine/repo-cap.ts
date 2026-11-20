import type { RepoCap, ShellCap } from "@arise/sdk/plugin";
import { ignoreFailure } from "@arise/sdk/ports";
import { ConfigError } from "../fsm/errors.js";
import type { RepoResult } from "../repo-port.js";
import { required } from "../required.js";
import { block } from "./human.js";
import { questDir } from "./quest-dir.js";
import { workspaceDelta } from "./quest-vars.js";
import type { StepScope } from "./step-scope.js";

const NO_REPO = "this quest has no repository";

function unavailable(): never {
  throw new ConfigError(NO_REPO);
}

export function noRepoCap(): RepoCap {
  return {
    available: () => false,
    dir: unavailable,
    path: unavailable,
    base: unavailable,
    save: () => Promise.resolve(false),
    diff: () => Promise.resolve(""),
    update: () => Promise.reject(new ConfigError(NO_REPO)),
    publish: () => Promise.reject(new ConfigError(NO_REPO)),
    headSha: () => Promise.reject(new ConfigError(NO_REPO)),
    ahead: () => Promise.reject(new ConfigError(NO_REPO)),
  };
}

export function repoCap(s: StepScope): RepoCap {
  const { d, questId } = s;
  const quest = () => d.store.quests.must(questId);
  if (quest().repo_id === null) return noRepoCap();
  const dir = (): string => required(quest().workdir, "workspace");
  const base = (): string => d.config.workspace.base;
  const { repo } = d.ports;
  const settled = async (done: RepoResult): Promise<boolean> => {
    if (!done.ok) await block(d, questId, done.reason ?? "repository update failed");
    return done.ok;
  };
  return {
    available: () => true,
    dir,
    path: () => d.store.repos.must(quest().repo_id).path,
    base,
    save: (message) => repo.save(dir(), message),
    diff: () => workspaceDelta(d, questId),
    headSha: () => repo.headSha(dir()),
    ahead: () => repo.ahead(dir(), base()),
    update: async () => settled(await repo.update({ dir: dir(), base: base() })),
    publish: async () => {
      const done = await repo.publish({ dir: dir(), ref: required(quest().ref, "ref"), base: base() });
      if (!(await settled(done))) return false;
      d.life.markPublished(questId);
      return true;
    },
  };
}

export async function switchRepo(s: StepScope, path: string): Promise<void> {
  const { d, questId } = s;
  if (d.useRepo === undefined) throw new ConfigError("this engine cannot switch repositories");
  const id = await d.useRepo(path);
  const q = d.store.quests.must(questId);
  if (id === q.repo_id) return;
  const repo = d.store.repos.must(id);
  const opened = await d.ports.repo.open({ questId, slug: q.slug, repoPath: repo.path, base: d.config.workspace.base });
  d.life.switchRepo(questId, id, opened);
  if (q.workdir !== null)
    await ignoreFailure(d.ports.repo.release(q.workdir), (message) => {
      d.life.event(questId, "repo.release", message);
    });
}

export function shellCap(s: StepScope): ShellCap {
  const { d, questId } = s;
  return { run: (commands) => d.ports.shell.run(questDir(d, questId), commands) };
}
