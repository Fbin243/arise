# Claude account recovery

## Behavior

Model discovery returns usable models alongside request-scoped provider errors. Failure to start or prepare an isolated Claude worker, register its external connection, read its credentials or list its models does not hide working shared providers. Shared Claude models never stand in for a failed isolated account. The next successful request has no stale errors. Warnings identify the endpoint and available HTTP status without response bodies, credentials, authorization headers or authentication output.

The SDK adds optional `listModels(): Promise<ModelListing>` while retaining `models(): Promise<ModelEntry[]>`. Legacy adapters remain valid; the HTTP route supplies an empty errors array for them. `GET /api/models` returns HTTP 200 with `{ available, errors }`. `arise model` prints models to stdout and warnings to stderr.

`arise login claude-agent` starts the existing daemon connection flow for command/external methods, prints a sanitized attempt identifier and polls until worker validation and profile persistence complete. It reports safe failure diagnostics instead of claiming success before persistence. SIGINT, SIGTERM, timeout and failed status requests cancel unfinished attempts; signal listeners are removed on exit. It does not print raw authentication instructions. API-key input and other providers' OAuth flows are unchanged.

An isolated sign-in must pass the official CLI subscription check and private worker preparation before a profile is saved. Failed preparation does not register a shared profile. Each attempt owns only its newly allocated UUID directory. Spawn, authentication, cancellation, rollback and daemon shutdown failures clean that directory; a successfully saved profile takes ownership only after persistence. Save and shutdown are serialized through the attempt lease. Retries allocate fresh UUIDs. No historical namespace scan or deletion occurs, and shared login mode owns no isolated directory.

Native worker preparation failures preserve sanitized endpoint/status diagnostics in connection status. Unrelated save errors remain generic. Replacement persists the new routing binding before deleting the old credential. Failed binding writes leave in-memory routing unchanged; a later replacement failure removes the staged binding from memory and disk while keeping the original credential and namespace.

## Issue #83 reproduction evidence

Reproduced on Darwin arm64 from base revision `47c1a5e` with the exact `@opencode/client` dependency, **2.4.2**. The runtime version policy still derives from that dependency, not from this document. The repository installer downloaded the official checksum-verified binary under a temporary HOME. A private owned server used temporary config, storage, state and `CLAUDE_CONFIG_DIR`, an explicit binary path, a minimal environment and its own authentication. Personal runtime binaries, credentials and daemon state were not changed.

- `GET /api/info`: version `2.4.2`.
- `GET /openapi.json`: HTTP 200; `POST /api/integration/{integrationID}/connect/external` exists as `integration.connect.external`, with 204, 400, 401 and 404 responses. Declared 404 errors include `IntegrationNotFoundError` and `LocationNotFoundError`.
- Authenticated `POST /api/integration/claude-agent/connect/external`, with `methodID: "claude-login"` and a test label: HTTP 404, `_tag: "IntegrationNotFoundError"`, `integrationID: "claude-agent"` in the pristine unauthenticated runtime.

This distinguishes an unavailable integration from an absent route. There is no evidence for a version compatibility gate, so none is added and the runtime pin is unchanged. The first cold executable probe exceeded the owned-server version deadline; warming the temporary binary allowed the isolated API reproduction. The server was stopped afterward.

## Acceptance limits

Related adapter, SDK, HTTP and CLI regressions cover partial discovery, diagnostics/redaction, retries, save failures, isolated routing and exact attempt ownership, plus CLI completion/interruption, public worker-404 status and rollback-safe replacement binding. Local `bun run check:fast` passed lint, formatting, workspace typechecking and 254 smoke tests; the related regression run passed 103 tests across 18 files (549 assertions). Validation is limited to those tests and the fast check, plus the mandatory forbidden-path pre-commit gate. Full CI and coverage approval on the exact final revision remain required before merge.

No authenticated Claude Pro/Max credentials were available to this reproduction. Successful live subscription registration, real provider model listing and provider spend are **not validated**. The clean-runtime 404 is not a claim that authenticated 2.4.2 Claude integration is unsupported. Historical 2.3.x schema, permission and fixture observations elsewhere remain historical and are not acceptance evidence for the current dependency pin.

This document is the pipeline handoff evidence; no PR, push or CI run is performed by this task.
