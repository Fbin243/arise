import { API_VERSION, type Module } from "@arise/sdk";
import { CodeConfigSchema } from "./config.js";
import { planAction } from "./plan-action.js";
import { verifyAction } from "./verify-action.js";

export const code: Module = {
  id: "code",
  apiVersion: API_VERSION,
  description: "Plan, verify and the code-quest pipeline with its five agents",
  configSchema: CodeConfigSchema,
  outputs: ["plan.text"],
  actions: [planAction, verifyAction],
};
