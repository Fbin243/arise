# Extensions reference

Compatibility: API 1, config 1, protocol 2. Sources: `docs/packs.md`, `docs/api.md` (Packs, Integrations and accounts), `packages/cli/src/pack-command.ts`, `packages/mcp/src/pack-tools.ts`, `packages/mcp/src/integration-tools.ts`. Inspect installed help and MCP schemas; missing operations remain unavailable.

Pack precedence: builtin < pack < user < project. Full entry identities use owner/pack:entry; short names must be unambiguous. Project pack installs win over the same user pack. Installed files are immutable through the installer, not tamper-proof against their owner.

Integrations own modules.<id>.enabled and module options, including bundled enable state. Packs own packs.<id>.config and installed-pack enabled. Bundled pack enable flags return 409; integration toggles remove stale bundled enabled settings in the same file. Required integrations can be missing/disabled; installation never enables them automatically.

Pack locks record commits/content hashes including paths and executable flags. Review tokens bind staged content, expire after 30 minutes and fail if staging changes. This is not publisher authentication. Updates can remove old installed versions; preserve a deliberate recovery copy before changing.

Pack scope CLI flags are `--project --repo <absolute-path>`; repo also selects project scope. Definition/project resolution requires a managed repo. `pack init` is local; validate/test/inspection/publication paths must exist on the daemon.

Pack test scenarios can use fake agents and local stand-ins; scripts still run unsandboxed. Manifest requires.packs/integrations/env/bins declares dependencies. Manifest permissions are declarations, not enforced confinement. Runtime contract compatibility uses arise major/API 1 with a range such as >=1.0 <2; pack semver is independent.

Publish requires committed contents even for dry-run. Without dry-run it creates a local tag, never pushes or signs it, and does not automatically run all scenarios. Request separate authority for publication. No upgrade skill/API contract is assumed.
