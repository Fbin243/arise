export const surfaceTransportExceptions = [
  {
    listener: "daemon",
    method: "GET",
    path: "/api/chats/:id/files/:file",
    reason: "Browser binary attachment preview and download; chat_get exposes file metadata and agent prompts include local file paths",
  },
  {
    listener: "daemon",
    method: "GET",
    path: "/api/janitor/events",
    reason: "Dashboard janitor report stream; automation reads janitor_status or observes arise.janitor.completed events",
  },
  {
    listener: "daemon",
    method: "GET",
    path: "/api/quests/:id/workdir/watch",
    reason: "Browser filesystem invalidation stream; automation reads changes, tree and diff explicitly",
  },
  {
    listener: "daemon",
    method: "GET",
    path: "/api/upgrade/versions",
    reason: "Dashboard release picker; automation uses upgrade check and exact inspection",
  },
  {
    listener: "daemon",
    method: "GET",
    path: "/api/upgrade/preferences",
    reason: "Dashboard automatic check scheduling preference",
  },
  {
    listener: "daemon",
    method: "PUT",
    path: "/api/upgrade/preferences",
    reason: "Dashboard automatic check scheduling preference",
  },
  {
    listener: "daemon",
    method: "GET",
    path: "/api/upgrade/readiness",
    reason: "Internal maintenance-worker readiness proof, not an operator upgrade action",
  },
  {
    listener: "daemon",
    method: "POST",
    path: "/api/upgrade/commit",
    reason: "Internal nonce-bound maintenance-worker handoff; never exposed as an operator approval",
  },
  {
    listener: "daemon",
    method: "POST",
    path: "/api/upgrade/hold",
    reason: "Internal nonce-bound maintenance-worker control, not a general operator tool",
  },
  {
    listener: "daemon",
    method: "POST",
    path: "/api/upgrade/desktop/prepare",
    reason: "Native desktop handoff drains the owned daemon before stopping it",
  },
  {
    listener: "daemon",
    method: "POST",
    path: "/api/upgrade/desktop/cancel",
    reason: "Native desktop handoff cancels preparation before shutdown is sealed",
  },
  {
    listener: "daemon",
    method: "POST",
    path: "/api/upgrade/desktop/seal",
    reason: "Native desktop handoff closes the cancellation window before stopping the owned daemon",
  },
  {
    listener: "daemon",
    method: "POST",
    path: "/api/upgrade/desktop/abort",
    reason: "Native desktop handoff releases maintenance when the shell cannot complete shutdown",
  },
  {
    listener: "daemon",
    method: "GET",
    path: "/auth",
    reason: "Browser-only one-use code exchange sets a session cookie; use dashboard_login for the sensitive login path",
  },
  {
    listener: "daemon",
    method: "POST",
    path: "/api/dashboard/logout",
    reason: "Browser session cookie invalidation; bearer automation must not simulate browser cookie management",
  },
  {
    listener: "daemon",
    method: "GET",
    path: "/*",
    reason: "Dashboard and static asset fallback, not a product operation",
  },
  {
    listener: "daemon",
    method: "OPTIONS",
    path: "/api/*",
    reason: "CORS preflight handled by middleware, not a product operation",
  },
  {
    listener: "webhook",
    method: "GET",
    path: "/health",
    reason: "Separate ingress listener liveness, not authenticated daemon health",
  },
  {
    listener: "webhook",
    method: "POST",
    path: "/hooks/:id",
    reason: "Production delivery uses webhook verification, dedupe and limits; webhook_test explicitly bypasses verification",
  },
] as const;

export const surfaceLocalExceptions = [
  { id: "binary_install", reason: "Installs local executable; bootstrap only" },
  { id: "daemon_launch", reason: "Owns a local process; bootstrap only" },
  { id: "version", reason: "Reports the local executable version" },
  { id: "pack_scaffold", reason: "Creates local authoring files" },
  { id: "skill_import", reason: "Imports local skill content into the selected configuration" },
  { id: "external_agent_config", reason: "Client-local installation, not a daemon registry mutation" },
] as const;

export const surfaceDeferredCapabilities = [
  {
    id: "nested_file_authoring",
    reason: "Authoring APIs intentionally support flat safe basenames only, not nested script or definition paths",
  },
  { id: "upgrade_trust", reason: "Mounted upgrade contract does not provision production trusted signing keys or authorize an upgrade" },
  { id: "bounded_reads", reason: "Catalog types preserve upstream contracts; client metadata does not bound upstream collections" },
  {
    id: "mcp_cli_parity",
    reason: "MCP names cover mounted operations; complete CLI flag/body mappings and end-to-end frontend parity remain under verification",
  },
] as const;
