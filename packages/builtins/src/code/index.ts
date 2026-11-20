import { API_VERSION, defineIntegration } from "@arise/sdk";
import { type CodeConfig, CodeConfigSchema } from "./config.js";
import { planStep } from "./plan-step.js";
import { verifyStep } from "./verify-step.js";

export const integration = defineIntegration<CodeConfig>({
  id: "code",
  apiVersion: API_VERSION,
  description: "Plan, verify and the code-quest pipeline with its five bots",
  configSchema: CodeConfigSchema,
  defaultPipeline: "code-quest",
  outputs: ["plan.text"],
  steps: {
    "code.plan": planStep,
    "code.verify": verifyStep,
  },
});
