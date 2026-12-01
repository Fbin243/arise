# Bindings reference

Compatibility: API 1, config 1; protocol 2 for file scripts. Sources: `docs/config.md` (Agents, tools and runtimes; OpenCode permissions), `docs/setup.md`, `packages/adapters/package.json`, `packages/adapters/src/runtime-opencode/policy.ts`. Check installed CLI help and MCP schemas first. Discover the supported runtime dependency from the adapters manifest and verify daemon runtime diagnostics separately from the external client's version.

Safe starting agent fragment:

```yaml
runtime: opencode
permissions:
  workspace: read
  shell: []
skills: []
mcps: []
system: Summarize evidence without editing files.
```

Supply a separately chosen available model through file/global/agent override before enabling model work. A narrowly reviewed command pattern could be `bun run lint *`; every argument after the wildcard remains unchecked. Patterns are used as written: no wildcard is automatically appended. Avoid blanket shell/interpreter prefixes and shell metacharacters. Pattern treatment of chained commands is unverified.

The old tools registry is deprecated. Migrate literal command/args into minimal shell patterns, dropping unsupported template placeholders and reviewing resulting authority; do not set a blanket runtime shell boolean. Step `with.skills`/`with.mcps` extends agent bindings only for that step. Runtime MCP names are generated per agent. Environment configuration uses names or secret references, not literal secrets.

Local MCP definitions use command/args; remote definitions use url, with environment/header handling reviewed separately. They are runtime bindings, not the external host's MCP client configuration. Runtime skills use `skills/<id>/SKILL.md`; external administrative skills live separately at `defaults/agent-skills/`.

Guardrails attach at global/pipeline/agent levels and run beforeAgent/afterAgent/beforeStep/afterStep; they are separate from tool permissions. Unknown bindings and models must be fixed through validation. No executable-runtime registry, OS sandbox or automatic provider login is promised.
