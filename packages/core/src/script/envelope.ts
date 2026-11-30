import type { StepContext } from "@arise/sdk/plugin";

export function cwdOf(ctx: Pick<StepContext, "quest">): string {
  const { quest } = ctx;
  return quest.workdir ?? quest.repoPath ?? process.cwd();
}

export function stepEnvelope(ctx: StepContext, fields: Record<string, string>): Record<string, unknown> {
  const { quest } = ctx;
  return {
    quest: {
      ...fields,
      id: quest.id,
      title: quest.title,
      prompt: quest.prompt,
      ref: quest.ref,
      plan: ctx.facts.get("plan.text") ?? null,
    },
    step: { id: ctx.step.id },
    dir: cwdOf(ctx),
    entering: ctx.entering,
    input: ctx.input ?? null,
    facts: ctx.facts.all(),
    steps: ctx.steps,
    params: ctx.with,
  };
}
