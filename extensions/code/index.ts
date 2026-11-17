import { API_VERSION, defineExtension } from "@arise/sdk";
import { type CodeConfig, CodeConfigSchema } from "./src/config.js";
import { planStep } from "./src/plan-step.js";
import { verifyStep } from "./src/verify-step.js";

export const extension = defineExtension<CodeConfig>({
  id: "code",
  apiVersion: API_VERSION,
  description: "Plan, verify and the code-quest pipeline with its five bots",
  configSchema: CodeConfigSchema,
  defaultPipeline: "code-quest",
  steps: {
    "code.plan": planStep,
    "code.verify": verifyStep,
  },
});
