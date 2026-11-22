export class StepCancelled extends Error {
  constructor(readonly owner: string) {
    super(`step ${owner} was cancelled`);
  }
}

export interface StepRun {
  owner: string;
  sessions: Set<string>;
  ctl: AbortController;
  cancelled: boolean;
  needsHuman: boolean;
}

export class StepRuns {
  private readonly runs = new Map<string, StepRun>();

  private key(questId: string, owner: string): string {
    return `${questId}:${owner}`;
  }

  begin(questId: string, owner: string): StepRun {
    const run: StepRun = { owner, sessions: new Set(), ctl: new AbortController(), cancelled: false, needsHuman: false };
    this.runs.set(this.key(questId, owner), run);
    return run;
  }

  of(questId: string, owner: string): StepRun {
    return this.runs.get(this.key(questId, owner)) ?? this.begin(questId, owner);
  }

  cancel(run: StepRun): void {
    run.cancelled = true;
    run.ctl.abort();
  }

  release(questId: string, run: StepRun): void {
    if (this.runs.get(this.key(questId, run.owner)) === run) this.runs.delete(this.key(questId, run.owner));
  }
}
