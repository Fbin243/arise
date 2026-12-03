import { z } from "@arise/sdk";
import { type CheckCompletion, compareCompletions } from "./checks.js";

const MAX_TRACKED_HEADS = 4096;
const completionSchema = z.object({ id: z.number(), time: z.number(), name: z.string().optional() });
const stateSchema = z.object({
  scope: z.string(),
  success: completionSchema.optional(),
  failure: completionSchema.optional(),
});

type CompletionState = z.infer<typeof stateSchema>;
type Outcome = "success" | "failure";

function isNewer(candidate: CheckCompletion | undefined, prior: CheckCompletion | undefined): candidate is CheckCompletion {
  return candidate !== undefined && (prior === undefined || compareCompletions(candidate, prior) > 0);
}

export function newestRecorded(keys: readonly string[], prefix: string): CheckCompletion | undefined {
  let newest: CheckCompletion | undefined;
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    const suffix = /^(\d+):(-?\d+)$/.exec(key.slice(prefix.length));
    if (suffix === null) continue;
    const id = Number(suffix[1]);
    const time = Number(suffix[2]);
    if (!Number.isFinite(id) || !Number.isFinite(time)) continue;
    const completion = { id, time };
    if (isNewer(completion, newest)) newest = completion;
  }
  return newest;
}

function restore(state: CompletionState, saved: unknown): void {
  const parsed = stateSchema.safeParse(saved);
  if (!parsed.success || parsed.data.scope !== state.scope) return;
  for (const outcome of ["success", "failure"] as const) {
    const prior = parsed.data[outcome];
    const current = state[outcome];
    if (isNewer(prior, current)) state[outcome] = prior;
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
      accepts(outcome: Outcome, observed: CheckCompletion & { name: string }, recorded?: CheckCompletion): boolean {
        if (isNewer(recorded, state[outcome])) {
          state[outcome] = recorded;
          remember(scope, state);
        }
        const prior = state[outcome];
        if (prior !== undefined && compareCompletions(observed, prior) < 0) return false;
        state[outcome] = observed;
        if (prior?.name !== observed.name || isNewer(observed, prior)) remember(scope, state);
        return true;
      },
    };
  };
}
