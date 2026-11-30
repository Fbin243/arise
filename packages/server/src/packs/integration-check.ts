export type IntegrationStates = ReadonlyMap<string, boolean>;

export type IntegrationState = "ok" | "disabled" | "missing";

export interface IntegrationRequirement {
  id: string;
  state: IntegrationState;
}

export interface IntegrationIssues {
  problems: string[];
  warnings: string[];
}

export function integrationState(id: string, states: IntegrationStates): IntegrationState {
  const active = states.get(id);
  if (active === undefined) return "missing";
  return active ? "ok" : "disabled";
}

export function requirementsOf(required: readonly string[], states: IntegrationStates): IntegrationRequirement[] {
  return required.map((id) => ({ id, state: integrationState(id, states) }));
}

export function integrationIssues(packId: string, required: readonly string[], states: IntegrationStates | undefined): IntegrationIssues {
  const issues: IntegrationIssues = { problems: [], warnings: [] };
  if (states === undefined) return issues;
  for (const { id, state } of requirementsOf(required, states)) {
    if (state === "missing") issues.problems.push(`pack ${packId} requires integration ${id}, which does not exist`);
    if (state === "disabled") issues.warnings.push(`pack ${packId} requires integration ${id}, which is not active`);
  }
  return issues;
}

export function statesOf(entries: ReadonlyArray<{ id: string; status: string }>): IntegrationStates {
  return new Map(entries.map((entry) => [entry.id, entry.status === "active"]));
}
