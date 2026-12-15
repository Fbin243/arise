export interface StepFacts {
  approvalWait: boolean;
  haltedStep: boolean;
  runningStep: boolean;
  stepsComplete: boolean;
  waiting: boolean;
}

interface StepDef {
  id: string;
  uses: string;
}

interface StepRow {
  step_id: string;
  status: string;
}

export function stepFactsOf(defs: StepDef[], rows: StepRow[]): StepFacts {
  const status = new Map(rows.map((r) => [r.step_id, r.status]));
  return {
    approvalWait: defs.some((d) => d.uses === "approval" && status.get(d.id) === "wait"),
    haltedStep: rows.some((row) => row.status === "halted"),
    runningStep: rows.some((row) => row.status === "running"),
    stepsComplete: defs.length > 0 && defs.every((d) => status.get(d.id) === "success"),
    waiting: defs.some((d) => d.uses !== "approval" && status.get(d.id) === "wait"),
  };
}
