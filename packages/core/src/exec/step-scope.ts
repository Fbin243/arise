import type { StepInput } from "@arise/sdk/plugin";
import type { Step } from "../registry/schemas/pipeline.js";
import type { EngineDeps } from "./deps.js";
import type { StepRun } from "./step-runs.js";

export interface StepScope {
  d: EngineDeps;
  questId: string;
  step: Step;
  input: StepInput | undefined;
  entering: boolean;
  run: StepRun;
  source: string;
  slot?: number | undefined;
}
