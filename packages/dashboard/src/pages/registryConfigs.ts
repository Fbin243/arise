import type { RegistryConfig } from "../components/RegistryPage";
import { asString, asStrings } from "../json";

const access = ["read-only", "worktree-write"];

export const botsConfig: RegistryConfig = {
  tab: "bots",
  kind: "bots",
  title: "Bots",
  noun: "bot",
  blurb:
    "Agent definitions: role, model, prompt, access and default capabilities. Builtin bots can be overridden or disabled, never deleted.",
  describe: (e) => `${asString(e.value.role)} · ${asString(e.value.model)}`,
  fields: [
    { key: "name", label: "display name", kind: "text" },
    { key: "role", label: "role", kind: "text" },
    { key: "model", label: "model", kind: "text", mono: true, placeholder: "provider/model" },
    { key: "access", label: "access", kind: "select", options: access },
    { key: "description", label: "description", kind: "text" },
    { key: "system", label: "system prompt", kind: "textarea", rows: 10, mono: true },
    { key: "skills", label: "default skills", kind: "refs", refKind: "skills" },
    { key: "tools", label: "default tools", kind: "refs", refKind: "tools" },
    { key: "mcps", label: "default mcps", kind: "refs", refKind: "mcps" },
  ],
  template: {
    value: { role: "", model: "", access: "read-only", description: "", system: "" },
    raw: "role: helper\nmodel: provider/model\naccess: read-only\ndescription: What this bot does\nskills: []\ntools: []\nmcps: []\n",
  },
};

export const skillsConfig: RegistryConfig = {
  tab: "skills",
  kind: "skills",
  title: "Skills",
  noun: "skill",
  blurb: "SKILL.md folders agents can load. Edit the body here or switch to raw to change the frontmatter too.",
  describe: (e) => asString(e.value.description),
  fields: [
    { key: "name", label: "name", kind: "text" },
    { key: "description", label: "description", kind: "text" },
    { key: "body", label: "SKILL.md body", kind: "textarea", rows: 18, mono: true },
  ],
  template: {
    value: { name: "", description: "", body: "" },
    raw: "---\nname: my-skill\ndescription: When to use this skill\n---\n\nInstructions for the agent.\n",
  },
};

export const mcpsConfig: RegistryConfig = {
  tab: "mcps",
  kind: "mcps",
  title: "MCP servers",
  noun: "server",
  blurb: "Stdio or HTTP MCP servers. Env and header values are names of variables in the daemon environment, never secrets.",
  describe: (e) => (asString(e.value.url) !== "" ? `http · ${asString(e.value.url)}` : `stdio · ${asString(e.value.command)}`),
  fields: [
    { key: "description", label: "description", kind: "text" },
    { key: "command", label: "command (stdio)", kind: "text", mono: true },
    { key: "args", label: "args (stdio)", kind: "list" },
    { key: "url", label: "url (http / sse)", kind: "text", mono: true },
    { key: "env", label: "env refs", kind: "map", hint: "VAR=DAEMON_ENV_NAME" },
    { key: "headers", label: "header refs", kind: "map", hint: "Header=DAEMON_ENV_NAME" },
  ],
  template: {
    value: { description: "", command: "", args: [] },
    raw: "description: My server\ncommand: npx\nargs: [-y, some-mcp-server]\nenv: {}\n",
  },
};

export const toolsConfig: RegistryConfig = {
  tab: "tools",
  kind: "tools",
  title: "Tools",
  noun: "tool",
  blurb: "Shell commands agents can call. Argument templates use {{name}} placeholders and tests run in a clean temp directory.",
  describe: (e) => `${asString(e.value.command)} ${asStrings(e.value.args).join(" ")}`.trim(),
  fields: [
    { key: "description", label: "description", kind: "text" },
    { key: "command", label: "command", kind: "text", mono: true },
    { key: "args", label: "args", kind: "list", hint: "Use {{name}} placeholders" },
    { key: "env", label: "env refs", kind: "map", hint: "VAR=DAEMON_ENV_NAME" },
  ],
  template: {
    value: { description: "", command: "echo", args: ["{{text}}"] },
    raw: "description: Echo text\ncommand: echo\nargs: ['{{text}}']\n",
  },
};

export const watchersConfig: RegistryConfig = {
  tab: "watchers",
  kind: "watchers",
  title: "Watchers",
  noun: "watcher",
  blurb: "Step-level waits on external events such as CI results, review comments or deployments.",
  describe: (e) => `${asString(e.value.kind)} · every ${String(e.value.intervalSec ?? "?")}s`,
  fields: [
    { key: "description", label: "description", kind: "text" },
    { key: "kind", label: "kind", kind: "select", options: ["vcs.pr", "vcs.ci", "vcs.review", "vcs.merged", "vcs.deployment"] },
    { key: "intervalSec", label: "poll interval (s)", kind: "number" },
    { key: "with", label: "options", kind: "json", rows: 5 },
  ],
  template: {
    value: { description: "", kind: "vcs.ci", intervalSec: 60, with: {} },
    raw: "description: My watcher\nkind: vcs.ci\nintervalSec: 60\nwith: {}\n",
  },
};

export const triggersConfig: RegistryConfig = {
  tab: "triggers",
  kind: "triggers",
  title: "Triggers",
  noun: "trigger",
  blurb: "Pipeline start conditions: run manually, from a GitHub webhook event, or on a cron schedule.",
  describe: (e) => `${asString(e.value.kind)} → ${asString(e.value.pipeline)}`,
  fields: [
    { key: "description", label: "description", kind: "text" },
    { key: "kind", label: "kind", kind: "select", options: ["manual", "webhook", "schedule"] },
    { key: "pipeline", label: "pipeline", kind: "ref", refKind: "pipelines" },
    { key: "prompt", label: "prompt template", kind: "textarea", rows: 4, mono: true },
    { key: "cron", label: "cron (schedule)", kind: "text", mono: true, placeholder: "0 9 * * 1-5" },
    { key: "timezone", label: "timezone", kind: "text", placeholder: "Europe/Berlin" },
    { key: "repo", label: "repo", kind: "text" },
    { key: "event.name", label: "event name (webhook)", kind: "text", placeholder: "issues" },
    { key: "event.action", label: "event action", kind: "text" },
    { key: "event.label", label: "event label", kind: "text" },
    { key: "event.branch", label: "event branch", kind: "text" },
  ],
  template: {
    value: { description: "", kind: "manual", pipeline: "code-quest", prompt: "" },
    raw: "description: My trigger\nkind: schedule\npipeline: code-quest\ncron: '0 9 * * 1-5'\nprompt: 'Daily run {{date}}'\n",
  },
};

export const pipelinesConfig: RegistryConfig = {
  tab: "pipelines",
  kind: "pipelines",
  title: "Pipelines",
  noun: "pipeline",
  blurb: "Pipelines are DAGs of steps defined in YAML. Saving validates the whole registry and the graph below refreshes from the daemon.",
  describe: (e) => `${String(Array.isArray(e.value.steps) ? e.value.steps.length : 0)} steps`,
  fields: null,
  template: {
    value: {},
    raw: "description: My pipeline\nsteps:\n  - id: work\n    kind: agent\n    stage: implementing\n    bot: implementer\n    prompt: '{{prompt}}'\n    commit: 'quest: {{title}}'\n",
  },
};
