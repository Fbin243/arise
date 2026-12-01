# Set up Arise with an external agent

This document addresses the **external supervising agent**, not an Arise runtime worker. Read it completely before acting. It accompanies the source package version `1.0.0`; that does not mean these changes have been published in a release. Pin this file and the installation to the same reviewed commit or release. Check actual command help, MCP tool schemas and capabilities before choosing a workflow.

## 1. Authority and stop rules

Inspect first. Obtain owner authority before installing software, editing durable configuration, starting processes, downloading untrusted packs, executing unreviewed scripts, enabling automation, spending provider money, publishing or writing to external services. Honor explicit task authority and owner-configured CLI grants without repeatedly asking for routine command approval. Show the exact target, scope and effects. Preserve existing work. A model-supplied confirmation flag is not human consent.

Stop when credentials, required authority, a supported platform, an approval channel or a verified artifact is unavailable. Report the exact checkpoint and continuation, not “setup complete.” Never ask for keys or OAuth codes in ordinary chat. Use a private client card, local terminal or dashboard. Read-only metadata is not OS isolation: daemon credentials grant full API authority.

## 2. Read a private pinned copy

A raw link can return 404 when the repository is private. The person sharing this guide should also share this fallback, because an unauthorized agent cannot read instructions hidden behind that link.

Use an existing authenticated GitHub session without printing its token:

```bash
gh api 'repos/Fbin243/arise/contents/docs/agent-setup.md?ref=<reviewed-commit-or-release>' --header 'Accept: application/vnd.github.raw+json'
```

Replace the placeholder with the agreed pin. Alternatively use an authenticated checkout, an attached copy of this file or a reviewed release bundle. Never put credentials in a URL or change repository visibility to make setup work.

## 3. Inspect prerequisites without mutation

Record OS, architecture, available disk space, executable paths and versions. Candidate targets are macOS/Linux arm64/x64; Windows is unsupported. Check the selected release's actual assets: a target name is not evidence an artifact exists or has passed platform acceptance.

Binary installation needs an authenticated download method, archive extraction and SHA-256 verification. Source installation needs Git and the Bun version declared by `package.json`. Agent execution requires the managed runtime version pinned by the exact `@opencode/client` dependency plus a separately configured provider; a facts-only smoke does not use either. Scripts require their interpreters. Do not install any prerequisite without consent. Cloudflared is optional and stays disabled.

Installation acceptance requires an agent runtime; recommend OpenCode, with **one shared supported version across all Arise instances**, not a separate per-project installation. The runtime installer uses `$HOME/.local/share/arise/runtime/opencode`, independently of `ARISE_HOME` and CLI destinations, without replacing or falling back to personal OpenCode on `PATH`. Each daemon retains separate runtime state. Existing no-runtime facts fixtures prove orchestration and fail-closed diagnostics only, not complete installation readiness. Shared installation is fixture-tested; real runtime/provider/platform acceptance remains separate.

## 4. Choose a pinned installation

Prefer an authenticated release download when the selected private release actually exists. Inspect its metadata, select the matching archive and download it together with `SHA256SUMS` through the already authenticated client. Require exactly one checksum entry for that archive and verify it **before extraction or execution**. Checksums detect corruption but are not publisher signatures.

For a source route, inspect the pinned checkout and its `scripts/install.sh`; the script verifies checksums but does not add GitHub authentication. Do not pipe an unauthenticated/private raw URL into a shell. With consent, install source dependencies using the frozen lockfile, run `bun run runtime:install`, then build and link using [Setup](setup.md). The release installer requires its bundled `opencode-version` and `install-runtime.sh` metadata and verifies or reuses the matching runtime before replacing Arise; historical archives without those files cannot satisfy this installer. Manual and desktop installations must perform the runtime prerequisite explicitly. Avoid modifying any unrelated checkout. Record the actual executable, `arise version`, API/config versions and pin; never infer a published version from a branch name.

## 5. Choose home, scope and loopback ports

Ask whether to reuse a durable home or first verify in a new private temporary home. Recommend a fresh temporary home; never reset, clear or overwrite an existing one. Use a working directory outside the Arise source and outside unrelated repositories for the first repo-free check.

Choose distinct free loopback main and webhook ports. Carry `ARISE_HOME`, `ARISE_PORT`, `ARISE_WEBHOOK_PORT` and `ARISE_TUNNEL=none` consistently into daemon, CLI and external-client configuration. `ARISE_API_URL`, when used, is an origin only and must match the main listener. Environment input alone cannot authorize remote credential forwarding.

Create only the approved empty home, with private permissions. Its initial configuration may contain `configVersion: 1` but must not set `model` or `summarizer.model`; do not inherit provider credentials or settings from the existing home. Optional integrations are unnecessary for the deterministic smoke and should remain disabled in the isolated fixture. Ask before later choosing a durable user/project scope.

## 6. Start and verify the owned daemon

Inspect for a matching running daemon before starting another. In the approved environment, run `arise daemon` in a user-owned terminal or a clearly tracked process. Record PID, home and both ports; never kill a process merely because it occupies a port.

Wait for public health with a deadline, then check authenticated system status, registry validation and doctor. A successful `/api/health` proves only liveness. Record missing runtime/provider checks separately: they do not prevent a no-provider facts pipeline, but they block a provider-backed task. Preserve relevant unrelated validation failures rather than relabeling the whole report “passed.” See [credentials and listeners](setup.md#credentials-and-listeners).

## 7. Connect the external client

Choose the client explicitly. Inspect its installed version and supported configuration schema. `arise mcp serve` is the stdio entry; it must be an absolute executable command, with only nonsecret home/loopback connection environment. Never write the API token into client configuration.

Use `arise agent connect` for a manual connection descriptor. Unsupported/unverified client adapters are print-only, not permission to guess a JSON/JSONC/TOML layout. Preserve unrelated MCP entries. Show the proposed client change, obtain consent, and use the host's supported settings UI or verified format adapter. A printed descriptor or successful file write does not prove the host connected: reload/reconnect and make an authenticated read in a new session if required.

The verified configuration adapter supports exactly OpenCode **2.3.2**, currently matching the managed runtime/client pin. This schema evidence does not establish runtime permission/isolation or host reconnect acceptance. It requires an explicit existing JSON/JSONC file, not a guessed default path. Preview with `arise agent connect --agent opencode --scope user --config /absolute/existing/opencode.jsonc --client-version 2.3.2 --dry-run --json`. It preserves unrelated bytes/comments and refuses conflicting entries, unsafe paths or changed files. Apply requires the preview hash plus trusted local authorization; JSON never prompts and a hash alone cannot authorize a write. No real-host reconnect acceptance has been performed.

Use `arise agent skills list` to inspect the shipped external skill bundle. Installation requires explicit client, scope and approved destination. Preview first; apply only after approval. These are external administrative skills, separate from runtime `skills import`. Verify checksums after installation; refuse modified/unowned conflicts rather than silently overwriting them. Custom destinations and unsupported clients require manual placement. See the command's actual help for the required flags.

MCP risk hints are advisory. High-risk operations without a trusted host approval channel fail closed; an opaque challenge or `confirm: true` does not prove consent. Continue through the user's local terminal/dashboard where supported, or stop with an action-needed checkpoint. Do not bypass this using direct HTTP from the agent. CLI JSON is useful for supported reads; a `CONFIRMATION_REQUIRED` error is not a successful write.

CLI JSON object file/stdin and inline pack configuration inputs are capped at 262144 UTF-8 bytes and reject numeric overflow. File/stdin decoding rejects malformed UTF-8; stdin must be redirected. MCP ordinary tool arguments have the same byte cap on their JSON serialization, including selectors and raw YAML strings, before approval or HTTP. Raw YAML remains byte-preserving and is semantically validated by the daemon; this frontend bound does not replace native schema validation. Private credential delivery and script-file content have separate contracts.

### Unattended CLI authority

Routine CLI commands, including `repo add`, `script test`, route previews, doctor get/scan, initialization, dashboard URL creation and pack reviews/search/outdated, run without a CLI approval callback in human and JSON modes. `script test` executes code but does not apply returned orchestration effects; route previews can execute routing/filter scripts. Neither is parse-only. Review the scripts and their permissions before invoking them.

Execution-changing commands remain gated by default. The optional user setting `cli.unattendedOperations` defaults to `[]`. Only the owner may authorize a durable change. For example, merge `cli: { unattendedOperations: [quest_start, quest_approve] }` into the selected daemon's `$ARISE_HOME/config.yaml`; revoke with `cli: { unattendedOperations: [] }`. Preserve unrelated configuration.

The exact supported names are `quest_start`, `quest_approve`, `quest_retry`, `quest_restart`, `quest_step_retry`, `quest_step_skip`, `quest_step_goto`, `quest_unpause`, `daemon_resume`, `cron_run`, `cron_enable`, `watch_add`, `watch_run`, `watch_reset`, `watch_remove`, `watch_resume` and `pipeline_run`. No wildcard or global bypass exists. Unknown names invalidate the CLI policy.

The CLI rereads user-scoped policy through authenticated HTTP on every eligible operation, using the selected daemon and connection/home configuration. Removing a grant revokes subsequent unattended use, not work already running. Project settings, packs, request bodies and consent-looking flags never grant this authority. Missing, malformed or unreachable policy falls back to trusted interactive approval, not permission. Credentials, OAuth, key changes, pack installation/publishing/removal, pack-trust settings and configuration replacement always remain outside the allowlist. Do not use CLI grants to bypass MCP policy. See [setup and revocation](setup.md#cli-unattended-operations).

## 8. Explain the two-minute glossary

A **request** is input; **routing** selects a **pipeline** definition; a **quest** is one run; a **step** performs an action. **Facts** are shared run data; step **outputs** belong to a step. A source emits an event, a trigger matches it and invokes an action. Managed triggers are editable definitions; compiled triggers derive from other configuration.

An external agent operates Arise; a runtime agent works inside a quest. Configuration is YAML; data-dependent computation belongs in a script. An inbound webhook is not an outbound channel. An integration supplies behavior; installed packs supply reviewed assets. “Extensions” combines those concepts, not a new API namespace. Permissions grant capabilities; guardrails inspect/modify/block calls, not an OS sandbox.

Relate one example to the user's goal and ask whether the distinction is clear before introducing advanced automation.

## 9. Interview for the real task

Ask only what is missing: desired outcome, example input/output, manual/scheduled/event source, repo or repo-free, services/data/tools, cadence/timezone, budget/model, workspace/network/secret needs, approval boundaries, failure behavior and delivery destination. Offer a simple manual default. Do not assume a coding, repository or merge workflow.

## 10. Review the first pipeline

Start with this deterministic repo-free definition, under an explicitly approved home. It does not need an agent, provider, script, MCP, shell grant, webhook or external destination:

```yaml
description: Verify local facts without provider calls.
steps:
  - id: record
    uses: facts.set
    with:
      values:
        setup.verified: true
        setup.message: Local deterministic smoke completed.
```

Use a unique ID such as `setup-smoke`; preserve an existing definition with that name. Show the one-step DAG and expected facts/output keys. The environment must have no model/summarizer model, otherwise even a title-generation path may spend money. A meaningful user task follows only after this smoke, the interview and explicit cost/effects approval.

## 11. Author, validate and read back

Save the pipeline through the supported HTTP-backed registry frontend, then read its authoring document and origin back and validate the selected configuration. For example, use the advertised `arise_registry_save` tool for `kind=pipelines`, exact ID, raw YAML and explicit user scope, followed by registry get/validate. Consult the actual tool schema; never substitute resolved normalized values for an authoring document.

Actions, events and watcher templates have constrained definition-authoring routes; script files have separate constrained routes. They support flat safe basenames, not arbitrary filesystem access or nested paths. Saves do not execute scripts. User assets belong in the approved `$ARISE_HOME` or registered project's `.arise`, never the Arise source or an immutable installed pack.

For later scripts use protocol **2 only**. Shell steps do not use the JSON script protocol. Prefer `permissions.shell` narrowly scoped allowlists, not deprecated tool entries or broad `"*"` grants. Resolve relevant validation errors; disclose unrelated errors.

## 12. Preview, consent and submit

There is no universal side-effect-free pipeline dry run. Validation, a route preview and actual execution have different guarantees; routing/filter and script tests execute code when configured. Routine CLI previews need no additional CLI approval callback, but must stay within owner-authorized script execution.

After reviewing the deterministic pipeline and obtaining execution authority, submit through the supported request frontend with full text/source, explicit pipeline, no repo and a fresh idempotency key. Preserve the complete accepted quest ID. The corresponding request body is:

```json
{ "text": "Verify local setup", "source": "cli", "pipeline": "setup-smoke", "key": "replace-with-a-fresh-setup-key" }
```

If the frontend requests a trusted approval channel and none exists, stop for the local user to perform the reviewed action; do not auto-approve or use another transport to evade the gate. For provider steps, first complete private credential setup, discover available models and obtain explicit budget approval. A webhook test never proves production signature/admission verification.

## 13. Observe and explain

Observe using exact quest IDs and bounded activity/read deadlines. Stop on completion, human wait, failure or deadline; do not poll indefinitely or invent durable event cursors. Record truncation and upstream unbounded-read limitations. Do not claim a client-side slice bounds server work.

Use `arise quest page --limit 100 --json` for bounded candidate windows, and keep following `next` even when search/filter results are empty. Summaries explicitly omit child-derived detail. `arise quest resolve <prefix> --json` preserves native missing/ambiguous errors. `arise quest transcript-page <id> --session <session-id> --json` reads one already known authorized session; its metadata states live consistency, text-only heuristic redaction, unknown upstream storage work and unverified runtime-version compatibility. Legacy quest detail/transcript collections remain unchanged, not bounded replacements.

`arise events --follow --timeout 5 --max-events 100 --json` and `arise logs --follow --timeout 5 --max-events 100 --json` emit NDJSON event frames followed by one summary frame, not a normal result envelope. `arise logs stream --follow` remains an equivalent spelling with the same options. Plain `arise logs --json` reads a bounded snapshot. Timeout is 1–30 seconds; event count is 1–200. Streams have frame/total-byte caps, cancellation and recognizable-credential redaction; errors go to stderr, including validation before the first frame. They provide no durable replay cursor.

For the smoke, verify `setup.verified=true`, the expected message and the `record` step's output keys. Explain the timeline and cost caveats. Show how to rerun with a fresh idempotency key and where to change the definition. For real tasks, distinguish runtime form replies from quest decisions and explain pause/stop/recovery. Never approve on the user's behalf.

## 14. Handoff and cleanup

Record only nonsecret pin/version, executable, home, ports, asset/client configuration paths, readiness results and the first complete quest ID. Record unsupported adapters, reconnect requirements, missing runtime/provider checks and any unfinished work.

Global STOP prevents work; it is not process shutdown. Shut down only the temporary process this guide started. Remove only owned temporary directories after consent; preserve durable configuration and user-modified skills. Keep the initial failure evidence redacted and bounded; use [Recovery](recovery.md), [API](api.md) and [Setup](setup.md) for diagnosis.

For maintenance, use the capability-gated [reviewed upgrade workflow](upgrading.md). Mounted routes do not establish signer trust or apply readiness. Preserve native blockers, obtain separate trusted approval for discovery, inspection, apply and cancellation, and never approve migrations automatically. Source installations still require manual maintenance.
