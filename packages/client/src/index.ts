export { type ApiClient, ApiError, type BodyOf, type Data, type Fetcher, type Success, createApiClient, unwrap } from "./api.js";
export { type EventHandlers, type EventOptions, parseFrames, subscribeEvents } from "./events.js";
export { authenticatedFetch, readApiToken } from "./auth.js";
export { daemonEnvironment } from "./auth.js";
export type { ApiErrorDetails, ErrorDetailValue } from "./error-details.js";
export { redactDiagnostics } from "./error-details.js";
export {
  observeEvents,
  observeLogs,
  observeUpgradeEvents,
  type ObservationOptions,
  type LogObservationOptions,
  type ObservationSummary,
  type ObservationFrame,
} from "./observation.js";
export {
  type ConnectionOptions,
  type DaemonConnection,
  type DaemonEnvironment,
  createConnectionFetch,
  resolveDaemonConnection,
} from "./connection.js";
export {
  agentSurface,
  type SurfaceCall,
  type SurfaceOperationId,
  type SurfaceRequest,
  type SurfaceResponse,
  surfaceRiskDescriptions,
} from "./surface-catalog.js";
export type { SurfaceMethod, SurfaceRisk } from "./surface-contract.js";
export { surfaceDeferredCapabilities, surfaceLocalExceptions, surfaceTransportExceptions } from "./surface-exceptions.js";
export { upgradeCapability, requireUpgradeCapability, type UpgradeCapability } from "./upgrade.js";
export { ApprovalPolicySchema, approvalOperation } from "@arise/sdk/approval-policy";
