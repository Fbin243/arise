import { join } from "node:path";

export type WorkdirPlan = { kind: "repo" } | { kind: "scratch"; dir: string } | { kind: "none" };

export interface WorkdirInput {
  questId: string;
  hasRepo: boolean;
  hasAgentStep: boolean;
  root: string;
}

export function planWorkdir(input: WorkdirInput): WorkdirPlan {
  if (input.hasRepo) return { kind: "repo" };
  if (input.hasAgentStep) return { kind: "scratch", dir: join(input.root, input.questId) };
  return { kind: "none" };
}
