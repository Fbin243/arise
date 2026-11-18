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
    {
      key: "schedule",
      label: "schedule",
      kind: "text",
      mono: true,
      placeholder: "every 30m | daily at 09:00 | weekdays at 09:00 | in 30m | 0 9 * * 1-5 | 2026-01-01T09:00:00Z",
      wide: true,
    },
    { key: "timezone", label: "timezone", kind: "text", placeholder: "Europe/Berlin" },
    { key: "concurrency", label: "overlap", kind: "select", options: ["skip", "parallel"] },
    { key: "catchUp", label: "catch up missed run", kind: "bool" },
    { key: "deliver", label: "deliver to", kind: "list", hint: "local, telegram or a notifier id" },
    {
      key: "action",
      label: "action",
      kind: "json",
      rows: 10,
      hint: "kind: script { run, args, env, timeoutSec } | agent { bot, prompt, model, skills } | pipeline { pipeline, repo, prompt }",
    },
  ],
  template: {
    value: {
      description: "",
      schedule: "every 1h",
      enabled: true,
      concurrency: "skip",
      catchUp: false,
      deliver: ["local"],
      action: { kind: "script", run: "my-check.sh", args: [], env: {}, timeoutSec: 60 },
    },
    raw: "description: My job\nschedule: every 1h\nenabled: true\nconcurrency: skip\ncatchUp: false\ndeliver: [local]\naction:\n  kind: script\n  run: my-check.sh\n  args: []\n  env: {}\n  timeoutSec: 60\n",
  },
};

export const webhooksConfig: RegistryConfig = {
  tab: "webhooks",
  kind: "webhooks",
  title: "Webhooks",
  noun: "webhook",
  describe: (e) => `/hooks/${e.id} · ${asString(e.value.signature) || "unsigned"}`,
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    {
      key: "secret",
      label: "secret",
      kind: "text",
      mono: true,
      placeholder: `\${MY_HOOK_SECRET}`,
      hint: "A key from the Keys page or an env var name",
    },
    { key: "signature", label: "signature", kind: "select", options: ["none", "github", "gitlab", "generic"] },
    { key: "signatureHeader", label: "signature header (generic)", kind: "text", mono: true, placeholder: "x-signature" },
    { key: "signaturePrefix", label: "signature prefix (generic)", kind: "text", mono: true, placeholder: "sha256=" },
    { key: "events", label: "event filter", kind: "list", hint: "Event header or object_kind values" },
    { key: "deliveryHeader", label: "delivery id header", kind: "text", mono: true },
    { key: "filter", label: "filter (dot paths)", kind: "json", rows: 3 },
    { key: "transform", label: "transform script", kind: "text", mono: true, placeholder: "my-transform.sh" },
    { key: "prompt", label: "prompt template", kind: "textarea", rows: 4, mono: true, hint: "{dot.path} placeholders" },
    { key: "actions", label: "actions", kind: "json", rows: 10, hint: "emit | pipeline | cron | agent" },
    { key: "deliver", label: "deliver to", kind: "list", hint: "local, telegram or a notifier id" },
    { key: "deliverOnly", label: "deliver only (no agent)", kind: "bool" },
    { key: "coalesce", label: "coalesce", kind: "json", rows: 3, hint: "{ key, windowSec, maxWaitSec }" },
    { key: "rateLimitPerMin", label: "rate limit per minute", kind: "number" },
    { key: "parser", label: "parser (built-in provider)", kind: "text", mono: true },
    { key: "verify", label: "verify (legacy)", kind: "json", rows: 3 },
  ],
  template: {
    value: { description: "", secret: "", signature: "none", filter: {}, actions: [] },
    raw: `description: My webhook\nsecret: '\${MY_HOOK_SECRET}'\nsignature: generic\nsignatureHeader: x-signature\nsignaturePrefix: 'sha256='\nprompt: 'Event {name}'\nactions:\n  - emit: custom.received\n    payloadMap: { id: payload.id }\n`,
  },
};

export const notifiersConfig: RegistryConfig = {
  tab: "notifiers",
  kind: "notifiers",
  title: "Notifiers",
  noun: "notifier",
  describe: (e) => `${asString(e.value.run)} ${asStrings(e.value.args).join(" ")}`.trim(),
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    { key: "run", label: "script", kind: "text", mono: true, placeholder: "my-notify.py" },
    { key: "args", label: "args", kind: "list" },
    { key: "env", label: "env", kind: "map", hint: `VAR=value, values may use \${KEY}` },
    { key: "timeoutSec", label: "timeout (s)", kind: "number" },
    {
      key: "events",
      label: "only these events",
      kind: "list",
      hint: "needs_human, cleared, failed, info, question, review; empty means all",
    },
  ],
  template: {
    value: { description: "", run: "my-notify.py", args: [], env: {}, timeoutSec: 30, events: [] },
    raw: `description: Send events to my chat tool\nrun: my-notify.py\nargs: []\nenv:\n  WEBHOOK_URL: '\${MY_WEBHOOK_URL}'\ntimeoutSec: 30\nevents: [needs_human, failed, cleared]\n`,
  },
};

export const watchersConfig: RegistryConfig = {
  tab: "watchers",
  kind: "watchers",
  title: "Watcher definitions",
  noun: "watcher",
  describe: (e) => `${asString(e.value.run)} · every ${asString(e.value.every)}`,
  fields: [
    { key: "description", label: "description", kind: "text", wide: true },
    { key: "run", label: "script", kind: "text", mono: true, placeholder: "my-watch.sh" },
    { key: "args", label: "args", kind: "list", hint: "{{param}} placeholders are replaced" },
    { key: "env", label: "env", kind: "map", hint: `VAR=value, values may use \${KEY}` },
    { key: "timeoutSec", label: "timeout (s)", kind: "number" },
    { key: "every", label: "poll every", kind: "text", mono: true, placeholder: "1m" },
    { key: "ttlMin", label: "default ttl (minutes)", kind: "number" },
    { key: "deliver", label: "deliver to", kind: "list", hint: "local, telegram or a notifier id" },
    { key: "params", label: "parameters", kind: "json", rows: 6, hint: "[{ name, description, required, default }]" },
    {
      key: "background",
      label: "always-on instances",
      kind: "json",
      rows: 5,
      hint: "[{ params: {...}, every }]; empty means on demand only",
    },
  ],
  template: {
    value: {
      description: "",
      run: "my-watch.sh",
      args: [],
      env: {},
      timeoutSec: 60,
      every: "1m",
      ttlMin: 120,
      deliver: ["local"],
      params: [{ name: "target", description: "what to watch", required: true }],
      background: [],
    },
    raw: "description: Watch something\nrun: my-watch.sh\nevery: 1m\nttlMin: 120\ndeliver: [local]\nparams:\n  - { name: target, description: what to watch, required: true }\nbackground: []\n",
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
