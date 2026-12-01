# Maintaining external administrator skills

`defaults/agent-skills/` ships generic product instructions for external supervising clients. It is deliberately separate from runtime `defaults/skills/`. Each skill's small `references/` file keeps essential instructions available to binary users without a source checkout.

The setup reference is `arise-setup/references/setup.md`. It is a maintained offline companion, not a frozen historical baseline or a release-readiness certificate. Reference filenames describe subjects, not editorial revisions. API, configuration and script protocol versions are actual contracts and remain explicit; in particular, the file script protocol is 2.

## Update policy

When behavior changes, update the relevant skill and its offline reference together. Review actual CLI registration, connected MCP schemas, server validation and tests. Keep source paths in each reference so maintainers can verify claims. Repository-relative source paths are maintainer evidence, not files an installed binary user must possess.

Use `arise version`, installed subcommand help, connected tool discovery, configuration preview's adapter evidence and daemon diagnostics as appropriate. In source development, package manifests own toolchain and dependency pins. Do not duplicate executable/client version pins in prose when authoritative discovery exists. Client schema compatibility, daemon runtime readiness and actual host reconnection are separate checkpoints.

Shipped instructions describe supported capabilities and unsupported prerequisites, never development plans, milestone snapshots, parent-worker ownership or anticipated integration. Missing upgrade support stays unavailable until the actual installed contract exists. A facts-only workflow proves orchestration, not successful runtime provisioning.

Load `skill-creator` before authoring or evaluating skills; load the OpenCode skill before changing OpenCode client guidance. Preserve a pre-edit snapshot outside the shipped directory. Run representative task prompts, inspect results, correct failures and distinguish deterministic contract tests from autonomous model behavior.

## Guards and their limits

- `bun run docs:check` scans skill Markdown. `scripts/agent-docs.ts` checks frontmatter, contained local links/fragments, a bounded set of CLI command/flag patterns and MCP registration names. It does not understand arbitrary prose, installation readiness or every nested input.
- `tests/agent-skills.test.ts` checks workflow structure, runtime-loader isolation and real schema validation of the documented pipeline and agent fragments. These tests must not require a historical commit/date or editorial filename suffix.
- `tests/agent-skill-maintenance.test.ts` rejects development-authority prose and duplicated toolchain pins, checks actual MCP discovery (including slash shorthand), exercises registry test body fidelity and fail-closed writes, verifies version-gated config preview and renamed binary asset inclusion.
- `scripts/embed-assets.ts` includes all defaults recursively and hashes their paths/content. Collection is packaging, not semantic review. The bundle reader and compiled-binary tests independently exercise distribution.
- `tests/agent-workflow.test.ts` executes the documented deterministic pipeline over authenticated MCP against an isolated daemon. It is workflow acceptance, not evidence that a model interprets the skill correctly.

Run focused skill, distribution, workflow and checker tests, `bun run docs:check`, `bun run forbidden-paths` and the required fast gate. Exact-revision full CI/package/diff coverage, supported platform execution and independent review remain separate gates.

## Behavioral evaluation

Use realistic prompts covering missing runtime, unsupported client version, full-ingress requests, explicit scope, denied authorization, script authoring and bounded diagnosis. Never use live providers, real user configuration or external client installation for maintenance evaluation; use temporary fixtures.

Keep prompts, outputs, assertions, grading and the skill-creator review viewer in an external workspace, not the shipped bundle. Label inline human/model interpretation separately from independently executed model runs. Do not invent token/timing comparisons or claim triggering quality from regex, schema or link checks. Review the viewer with the user before claiming the skills are behaviorally accepted.
