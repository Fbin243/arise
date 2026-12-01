---

name: arise-extensions
description: Review Arise integrations and installed packs, their ownership, trust, locks and dependencies. Use for Extensions configuration, pack inspection, update/restore, verification, authoring, testing or publication.
compatibility: Arise API 1, config 1; verify installed CLI and MCP capabilities.
---

# Arise extensions

## Prerequisites

Read the [extensions reference](references/extensions.md). Inspect `arise version`, CLI help, actual extension origin and explicit user/project scope. Ask desired change and review current configuration/lock before mutation.

## Procedure

1. Inventory with `arise integration list`, `arise pack list` and `arise pack verify`. Extensions is their combined UI, not an additional runtime or `/extensions` API.
2. Determine ownership: integrations own bundled enable state and module configuration; packs own bundled schema config and installed-pack enable state. A pack dependency never grants permission to enable an integration.
3. For an install/update/restore, review pinned source, content changes, scripts, binaries, environment names, permissions, dependencies and scope. Inspection may download; pack tests execute unsandboxed code.
4. Use only a supported review/confirmation workflow. Prefer explicit inspect/review then content-bound install. Combined CLI flows can be interactive; do not supply `--yes` automatically or treat it as a harmless convenience. If the client has no trusted human review channel, stop with action-needed rather than force installation.
5. After explicit content/scope consent, apply only the reviewed change, preserve lock/config and inspect reload problems. Do not edit immutable installed files.
6. For authoring use local `arise pack init`, then HTTP-backed validate/test against daemon-accessible paths. Fake-agent scenarios avoid provider calls but still execute scripts. Publication requires separate approval and committed reviewed content.

## Exact mappings

- `arise integration list`, `arise integration enable <id>`, `arise integration disable <id>`: select explicit `--scope user|project`, with registered `--repo` for project mutations; confirm installed help first.
- `arise pack list`, `arise pack verify`, `arise pack outdated`, `arise pack update <owner/name>`, `arise pack restore`, `arise pack remove <owner/name>`: named HTTP-backed workflows; outdated can contact upstream.
- `arise pack add <source>`: review and install flow, not a read-only inspection.
- `arise pack config <owner/name> --disable` / `--enable`: installed packs only; bundled enablement returns 409.
- `arise pack init <path> --id <owner/name>`, `arise pack validate <path>`, `arise pack test <path>`, `arise pack publish <path> --dry-run`: local scaffold then daemon operations.
- Use pack config `--config-json` or `--config-file` for input and boolean `--json` for output. Legacy string `--json <object>` is deprecated configuration input; never confuse it with structured output.
- MCP `arise_pack_inspect`, `arise_pack_install` and `arise_pack_cancel` expose separate review/apply/cancel phases; `arise_integration_get` reads ownership/configuration. Gate them by installed schema; if absent, report unavailable instead of inventing tools or curl.

## Safety

No automatic installs, updates, approvals, enabling, forced removal or provider spend. Trust declarations and hashes are not signatures or sandboxing. Keep credential values out of manifests, configs, arguments and chat.

## Verification

Verify selected scope lock and contents, dependency/integration readiness and reload problems. A passing pack verify is not provider/runtime readiness. A dry-run publish is not a full scenario suite; tests do not prove all external effects safe.

## Recovery

Preserve lock and affected contents before repair. Restore does not overwrite a tampered immutable version; stop relevant automation and recover only that exact directory with explicit authority. Remove changes the lock/dependency set, so is not a repair shortcut. Forced removal can break dependents. Do not infer application upgrade support from pack update support.
