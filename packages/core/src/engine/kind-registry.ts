import { IntegrationSet, type KindSets } from "../integrations/set.js";
import { CORE_STEP_KINDS } from "../registry/schemas.js";
import { required } from "../required.js";
import type { StepKind } from "./context.js";
import { KINDS } from "./kinds.js";
import { sdkContext } from "./sdk-context.js";

function adapt(id: string, set: IntegrationSet): StepKind | undefined {
  const entry = set.step(id);
  if (entry === undefined) return undefined;
  const { ext, def } = entry;
  const signal = def.signal;
  return {
    id,
    parallelSafe: () => def.parallelSafe,
    run: (ctx) => def.run(sdkContext(ctx, ext)),
    ...(signal === undefined ? {} : { signal: (ctx, s) => signal(sdkContext(ctx, ext), s) }),
  };
}

export class KindRegistry {
  constructor(readonly set: IntegrationSet = new IntegrationSet([])) {}

  has(id: string): boolean {
    return id in KINDS || this.set.step(id) !== undefined;
  }

  step(id: string): StepKind {
    return required(KINDS[id] ?? adapt(id, this.set), `step kind ${id}`);
  }

  sets(): KindSets {
    const base = this.set.kindSets();
    return {
      ...base,
      steps: new Set([...CORE_STEP_KINDS, ...base.steps]),
      stepOptions: (kind, options) => (kind in KINDS ? [] : base.stepOptions(kind, options)),
    };
  }
}
