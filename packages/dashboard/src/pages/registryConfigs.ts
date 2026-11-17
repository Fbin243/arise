import type { RegistryConfig } from "../components/RegistryPage";
import { asString, asStrings } from "../json";

const access = ["read-only", "worktree-write"];

export const botsConfig: RegistryConfig = {
  tab: "bots",
  kind: "bots",
  title: "Bots",
  noun: "bot",
  describe: (e) => `${asString(e.value.role)} · ${asString(e.value.model)}`,
  fields: [
    { key: "name", label: "display name", kind: "text" },
    { key: "role", label: "role", kind: "text" },
    { key: "model", label: "model", kind: "text", mono: true, placeholder: "provider/model" },
    { key: "access", label: "access", kind: "select", options: access },
    { key: "description", label: "description", kind: "text", wide: true },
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
  describe: (e) => asString(e.value.description),
  fields: [
    { key: "name", label: "name", kind: "text" },
    { key: "description", label: "description", kind: "text", wide: true },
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
  describe: (e) => (asString(e.value.url) !== "" ? `http · ${asString(e.value.url)}` : `stdio · ${asString(e.value.command)}`),
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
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
  describe: (e) => `${asString(e.value.command)} ${asStrings(e.value.args).join(" ")}`.trim(),
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    { key: "command", label: "command", kind: "text", mono: true },
    { key: "args", label: "args", kind: "list", hint: "Use {{name}} placeholders" },
    { key: "env", label: "env refs", kind: "map", hint: "VAR=DAEMON_ENV_NAME" },
  ],
  template: {
    value: { description: "", command: "echo", args: ["{{text}}"] },
    raw: "description: Echo text\ncommand: echo\nargs: ['{{text}}']\n",
  },
};

export const cronConfig: RegistryConfig = {
  tab: "cron",
  kind: "cron",
  title: "Cron jobs",
  noun: "job",
  describe: (e) => `${asString(e.value.schedule) || "manual"} · ${asString((e.value.action as { kind?: unknown } | undefined)?.kind)}`,
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    { key: "schedule", label: "schedule", kind: "text", mono: true, placeholder: "0 9 * * 1-5 | every 2h | once 2026-01-01T09:00:00Z" },
    { key: "timezone", label: "timezone", kind: "text", placeholder: "Europe/Berlin" },
    { key: "concurrency", label: "overlap", kind: "select", options: ["skip", "parallel"] },
    { key: "catchUp", label: "catch up missed run", kind: "bool" },
    { key: "action", label: "action", kind: "json", rows: 8 },
  ],
  template: {
    value: {
      description: "",
      schedule: "every 1h",
      enabled: true,
      concurrency: "skip",
      catchUp: false,
      action: { kind: "agent", bot: "", prompt: "" },
    },
    raw: "description: My job\nschedule: '0 9 * * 1-5'\nenabled: true\nconcurrency: skip\ncatchUp: false\naction:\n  kind: agent\n  bot: helper\n  prompt: 'Summarise the repository'\n",
  },
};

export const webhooksConfig: RegistryConfig = {
  tab: "webhooks",
  kind: "webhooks",
  title: "Webhooks",
  noun: "webhook",
  describe: (e) => `/hooks/${e.id} · ${asString(e.value.secret) || "no secret"}`,
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    { key: "secret", label: "secret env name", kind: "text", mono: true, placeholder: "MY_HOOK_SECRET" },
    { key: "verify", label: "verify", kind: "json", rows: 3 },
    { key: "parser", label: "parser (extension provider)", kind: "text", mono: true },
    { key: "deliveryHeader", label: "delivery id header", kind: "text", mono: true },
    { key: "filter", label: "filter", kind: "json", rows: 3 },
    { key: "actions", label: "actions", kind: "json", rows: 10 },
  ],
  template: {
    value: { description: "", secret: "", filter: {}, actions: [] },
    raw: "description: My webhook\nsecret: MY_HOOK_SECRET\nverify: { kind: hmac-sha256, header: x-signature, prefix: 'sha256=' }\nactions:\n  - emit: custom.received\n    payloadMap: { id: payload.id }\n",
  },
};

export const pipelinesConfig: RegistryConfig = {
  tab: "pipelines",
  kind: "pipelines",
  title: "Pipelines",
  noun: "pipeline",
  describe: (e) => `${String(Array.isArray(e.value.steps) ? e.value.steps.length : 0)} steps`,
  fields: null,
  template: {
    value: {},
    raw: "description: My pipeline\nsteps:\n  - id: work\n    kind: agent\n    bot: helper\n    prompt: '{{prompt}}'\n",
  },
};
