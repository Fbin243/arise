import { z } from "@arise/sdk";
import { type CheckCompletion, compareCompletions } from "./checks.js";

const MAX_TRACKED_HEADS = 4096;
const completionSchema = z.object({ id: z.number(), time: z.number() });
const stateSchema = z.object({
  scope: z.string(),
  success: completionSchema.optional(),
  failure: completionSchema.optional(),
});

type CompletionState = z.infer<typeof stateSchema>;
type Outcome = "success" | "failure";

function restore(state: CompletionState, saved: unknown): void {
  const parsed = stateSchema.safeParse(saved);
  if (!parsed.success || parsed.data.scope !== state.scope) return;
  for (const outcome of ["success", "failure"] as const) {
    const prior = parsed.data[outcome];
    const current = state[outcome];
    if (prior !== undefined && (current === undefined || compareCompletions(prior, current) > 0)) state[outcome] = prior;
  }
}

export function completionHistory() {
  const heads = new Map<string, CompletionState>();
  const remember = (scope: string, state: CompletionState) => {
    heads.delete(scope);
    heads.set(scope, { ...state });
    const oldest = heads.keys().next().value;
    if (heads.size > MAX_TRACKED_HEADS && oldest !== undefined) heads.delete(oldest);
  };
  return (scope: string, saved: unknown) => {
    const state = { ...(heads.get(scope) ?? { scope }) };
    restore(state, saved);
    if (state.success !== undefined || state.failure !== undefined) remember(scope, state);
    return {
      state,
      accepts(outcome: Outcome, observed: CheckCompletion | undefined): boolean {
        const prior = state[outcome];
        if (observed === undefined) return prior === undefined;
        if (prior !== undefined && compareCompletions(observed, prior) < 0) return false;
        state[outcome] = observed;
        if (prior === undefined || compareCompletions(observed, prior) > 0) remember(scope, state);
        return true;
      },
    };
  };
}
