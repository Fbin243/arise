import { git, porcelain } from "./exec.js";
import type { AgentLink } from "./types.js";

export function autoCommit(save: (dir: string, message: string) => Promise<boolean>): AgentLink {
  return {
    id: "repo.autoCommit",
    async after(call) {
      if (call.write && call.checkpoint !== undefined) await save(call.dir, call.checkpoint);
    },
  };
}

export function readGuard(): AgentLink {
  return {
    id: "repo.readGuard",
    async around(call, run) {
      if (call.write) return await run();
      const before = await porcelain(call.dir);
      const result = await run();
      if ((await porcelain(call.dir)) === before) return result;
      if (before === "") {
        await git(call.dir, ["reset", "--hard"]);
        await git(call.dir, ["clean", "-fd"]);
      }
      throw new Error(`read-only agent ${call.agent} modified the worktree`);
    },
  };
}
