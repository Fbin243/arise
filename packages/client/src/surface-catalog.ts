import { automationSurface } from "./surface-automation.js";
import { chatSurface } from "./surface-chats.js";
import type { SurfaceEndpoint, SurfaceInput, SurfaceOutput } from "./surface-contract.js";
import { questSurface } from "./surface-quests.js";
import { registrySurface } from "./surface-registry.js";
import { systemSurface } from "./surface-system.js";
import { definitionSurface } from "./surface-definitions.js";
import { pageSurface } from "./surface-pages.js";
import { upgradeSurface } from "./surface-upgrade.js";

export const agentSurface = {
  ...systemSurface,
  ...questSurface,
  ...chatSurface,
  ...automationSurface,
  ...registrySurface,
  ...definitionSurface,
  ...pageSurface,
  ...upgradeSurface,
} as const;

export type SurfaceOperationId = keyof typeof agentSurface;
export type SurfaceCall<Id extends SurfaceOperationId> = SurfaceEndpoint<(typeof agentSurface)[Id]>;
export type SurfaceRequest<Id extends SurfaceOperationId> = SurfaceInput<SurfaceCall<Id>>;
export type SurfaceResponse<Id extends SurfaceOperationId> = SurfaceOutput<SurfaceCall<Id>>;

export const surfaceRiskDescriptions = {
  R: "Read or validation without intended execution",
  N: "Network discovery or download; not a pure read",
  X: "Executes scripts, providers or actions",
  W: "Configuration or state mutation",
  D: "Destructive, replay, approval, credential or global mutation",
} as const;
