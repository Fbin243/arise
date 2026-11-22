import type { ActionResult, StepContext } from "@arise/sdk/plugin";
import type { ActionEntry, ActionRegistry } from "../actions/registry.js";

export function invokeAction(entry: ActionEntry, ctx: StepContext): Promise<ActionResult> {
  return entry.def.run(ctx);
}

export function invokeThen(actions: ActionRegistry, uses: string, ctx: StepContext): Promise<ActionResult> {
  return invokeAction(actions.must(uses), ctx);
}
