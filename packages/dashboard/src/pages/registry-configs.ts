import { ANIMALS, PALETTES, randomAvatar } from "../agent-avatar";
import type { RegistryConfig } from "../components/RegistryPage";
import type { Template } from "../components/RegistryEditor";
import { asString, asStrings } from "../json";
import { thenUses } from "../triggers-model";

const access = ["read", "write"];

export function withAvatar(template: Template, random: () => number = Math.random): Template {
  const avatar = randomAvatar(random);
  return {
    value: { ...template.value, avatar },
    raw: `${template.raw}avatar: { animal: ${avatar.animal}, color: ${avatar.color} }\n`,
  };
}

export const agentsConfig: RegistryConfig = {
  tab: "agents",
  kind: "agents",
  title: "Agents",
  noun: "agent",
  describe: (e) => `${asString(e.value["role"])} · ${asString(e.value["model"])}`,
  fields: [
    { key: "name", label: "display name", kind: "text" },
    { key: "role", label: "role", kind: "text" },
    { key: "model", label: "model", kind: "model", placeholder: "provider/model" },
    { key: "avatar.animal", label: "avatar animal", kind: "select", options: ANIMALS.map((animal) => animal.name) },
    { key: "avatar.color", label: "avatar color", kind: "select", options: PALETTES.map((palette) => palette.name) },
    { key: "runtime", label: "runtime", kind: "text", placeholder: "opencode" },
    { key: "permissions.workspace", label: "workspace", kind: "select", options: access },
    {
      key: "permissions.shell",
      label: "shell commands allowed",
      kind: "list",
      mono: true,
      hint: "Prefix patterns such as bun run lint *. Not a sandbox.",
    },
    { key: "description", label: "description", kind: "text", wide: true },
    { key: "system", label: "system prompt", kind: "textarea", rows: 10, mono: true },
    { key: "skills", label: "default skills", kind: "refs", refKind: "skills" },
    { key: "mcps", label: "default mcps", kind: "refs", refKind: "mcps" },
  ],
  template: {
    value: { role: "", model: "", runtime: "opencode", permissions: { workspace: "read", shell: [] }, description: "", system: "" },
    raw: "role: helper\nmodel: provider/model\nruntime: opencode\npermissions: { workspace: read, shell: [] }\ndescription: What this agent does\nskills: []\nmcps: []\n",
  },
  seed: withAvatar,
};

export const skillsConfig: RegistryConfig = {
  tab: "skills",
  kind: "skills",
  title: "Skills",
  noun: "skill",
  compact: true,
  describe: (e) => asString(e.value["description"]),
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
  describe: (e) => (asString(e.value["url"]) !== "" ? `http · ${asString(e.value["url"])}` : `stdio · ${asString(e.value["command"])}`),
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
  describe: (e) => `${asString(e.value["command"])} ${asStrings(e.value["args"]).join(" ")}`.trim(),
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    { key: "command", label: "command", kind: "text", mono: true },
    { key: "args", label: "args", kind: "list", hint: "Fixed leading arguments; the agent may append more. Matched as a command prefix, not a sandbox" },
    { key: "env", label: "env refs", kind: "map", hint: "VAR=DAEMON_ENV_NAME" },
  ],
  template: {
    value: { description: "", command: "echo", args: [] },
    raw: "description: Echo text\ncommand: echo\nargs: []\n",
  },
};

export const triggersConfig: RegistryConfig = {
  tab: "triggers",
  kind: "triggers",
  title: "Triggers",
  noun: "trigger",
  describe: (e) => `${asStrings(e.value["when"]).join(", ") || asString(e.value["when"])} → ${thenUses(e.value["then"])}`,
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    { key: "when", label: "when (events)", kind: "list", hint: "Event names, for example quest.completed" },
    { key: "match", label: "match (equality)", kind: "json", rows: 3, hint: "Use either match or if" },
    { key: "if", label: "if (expression)", kind: "text", mono: true, wide: true },
    { key: "filter", label: "filter script", kind: "text", mono: true, placeholder: "scripts/filter.py" },
    { key: "dedupeKey", label: "dedupe key", kind: "text", mono: true },
    { key: "debounce", label: "debounce", kind: "text", placeholder: "30s" },
    { key: "rateLimit", label: "rate limit", kind: "text", placeholder: "20/min" },
    { key: "concurrency", label: "concurrency", kind: "number" },
    { key: "then", label: "then", kind: "json", rows: 8, hint: "{ uses, with } or a list of them" },
  ],
  template: {
    value: { description: "", when: ["custom.example"], ["then"]: { uses: "event.emit", with: { event: "custom.seen" } } },
    raw: "description: React to an event\nwhen: custom.example\nthen:\n  uses: event.emit\n  with: { event: custom.seen }\n",
  },
};

export const cronConfig: RegistryConfig = {
  tab: "cron",
  kind: "cron",
  title: "Cron jobs",
  noun: "job",
  describe: (e) => `${asString(e.value["schedule"]) || "manual"} · ${asString((e.value["then"] as { uses?: unknown } | undefined)?.uses)}`,
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    {
      key: "schedule",
      label: "schedule",
      kind: "text",
      mono: true,
      placeholder: "0 8 * * 1-5",
      wide: true,
    },
    { key: "timezone", label: "timezone", kind: "text", placeholder: "Asia/Ho_Chi_Minh" },
    { key: "concurrency", label: "overlap", kind: "select", options: ["skip", "parallel"] },
    { key: "catchUp", label: "catch up missed run", kind: "bool" },
    { key: "deliver", label: "deliver to", kind: "list", hint: "local or a channel id" },
    { key: "then", label: "then", kind: "json", rows: 10, hint: "{ uses, with }" },
    { key: "expires", label: "expires", kind: "text", placeholder: "7d" },
    {
      key: "instances",
      label: "always-on instances",
      kind: "json",
      rows: 4,
      hint: "[{ params: {...}, every }]",
    },
  ],
  template: {
    value: {
      description: "",
      schedule: "0 * * * *",
      enabled: true,
      concurrency: "skip",
      catchUp: false,
      deliver: ["local"],
      ["then"]: { uses: "pipeline.start", with: { pipeline: "digest" } },
    },
    raw: 'description: My job\nschedule: "0 * * * *"\nenabled: true\nconcurrency: skip\ncatchUp: false\ndeliver: [local]\nthen:\n  uses: pipeline.start\n  with: { pipeline: digest }\n',
  },
};

export const webhooksConfig: RegistryConfig = {
  tab: "webhooks",
  kind: "webhooks",
  title: "Webhooks",
  noun: "webhook",
  describe: (e) => `/hooks/${e.id}`,
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    { key: "verify", label: "verify", kind: "json", rows: 4, hint: "{ hmac-sha256: { secret, header } } or { provider, secret }" },
    { key: "parser", label: "parser script or pack parser", kind: "text", mono: true, placeholder: "scripts/parse.py" },
    { key: "deliveryHeader", label: "delivery id header", kind: "text", mono: true },
    { key: "match", label: "match (equality)", kind: "json", rows: 3 },
    { key: "prompt", label: "prompt template", kind: "textarea", rows: 4, mono: true, hint: "{{ event.field }} lookups" },
    { key: "then", label: "then", kind: "json", rows: 10, hint: "[{ when, uses, with }]" },
    { key: "deliver", label: "deliver to", kind: "list", hint: "local or a channel id" },
    { key: "deliverOnly", label: "deliver only (no agent)", kind: "bool" },
    { key: "coalesce", label: "coalesce", kind: "json", rows: 3, hint: "{ key: '{{ event.id }}', window: 60s }" },
    { key: "rateLimit", label: "rate limit", kind: "text", placeholder: "120/min" },
  ],
  template: {
    value: { description: "", ["then"]: [] },
    raw: "description: My webhook\nverify: { hmac-sha256: { secret: MY_HOOK_SECRET, header: x-signature } }\nparser: scripts/parse.py\nthen:\n  - uses: event.emit\n    with: { event: custom.received, payload: { id: '{{ event.id }}' } }\n",
  },
};

export const channelsConfig: RegistryConfig = {
  tab: "channels",
  kind: "channels",
  title: "Channels",
  noun: "channel",
  describe: (e) => `${asString(e.value["run"]) || asString(e.value["send"])} ${asStrings(e.value["args"]).join(" ")}`.trim(),
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    { key: "send", label: "send script", kind: "text", mono: true, placeholder: "scripts/notify.py" },
    { key: "args", label: "args", kind: "list" },
    { key: "env", label: "env names", kind: "list", hint: "environment variable names, never values" },
    { key: "timeout", label: "timeout", kind: "text", placeholder: "30s" },
    { key: "defaults", label: "defaults", kind: "json", rows: 3 },
    { key: "events", label: "only these events", kind: "list" },
  ],
  template: {
    value: { description: "", send: "scripts/notify.py", args: [], env: ["MY_WEBHOOK_URL"], timeout: "30s", events: [] },
    raw: "description: Send events to my chat tool\nsend: scripts/notify.py\nargs: []\nenv: [MY_WEBHOOK_URL]\ntimeout: 30s\nevents: [needs_human, failed, quest.completed]\n",
  },
};

export const pipelinesConfig: RegistryConfig = {
  tab: "pipelines",
  kind: "pipelines",
  title: "Pipelines",
  noun: "pipeline",
  describe: (e) => `${String(Array.isArray(e.value["steps"]) ? e.value["steps"].length : 0)} steps`,
  fields: null,
  template: {
    value: {},
    raw: "description: My pipeline\nsteps:\n  - id: work\n    uses: agent\n    with: { agent: helper, prompt: '{{ quest.prompt }}' }\n",
  },
};
