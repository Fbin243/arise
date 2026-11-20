import { STEP_BASE_KEYS } from "./schemas.js";

export type Raw = Record<string, unknown>;

export interface Normalized {
  raw: Raw;
  notes: string[];
}

const BASE = new Set<string>(STEP_BASE_KEYS);
const MIGRATE_HINT = "run `arise migrate-config` to rewrite it";

export function isRaw(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function rawList(v: unknown): Raw[] {
  return Array.isArray(v) ? v.filter(isRaw) : [];
}

function omit(raw: Raw, keys: readonly string[]): Raw {
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !keys.includes(k)));
}

function renamed(raw: Raw, from: string, to: string): Raw {
  if (!(from in raw)) return raw;
  const { [from]: value, ...rest } = raw;
  return to in rest ? rest : { ...rest, [to]: value };
}

function reactOf(v: unknown): unknown {
  return Array.isArray(v) ? v.map((r) => (isRaw(r) ? renamed(r, "bot", "agent") : r)) : v;
}

function onOf(v: unknown): unknown {
  if (!isRaw(v) || !("changes" in v)) return v;
  const { changes, ...rest } = v;
  return "revise" in rest ? rest : { ...rest, revise: changes };
}

function optionsOf(kind: string, flat: Raw): Raw {
  const named = renamed(flat, "bot", "agent");
  const base = "react" in named ? { ...named, react: reactOf(named["react"]) } : named;
  return kind === "shell" ? renamed(base, "run", "shell") : base;
}

const USES: Record<string, string> = { shell: "script", notify: "channel.send" };

export function normalizeStep(step: Raw): { step: Raw; note: string | undefined } {
  const kind = step["kind"];
  if (typeof kind !== "string" || "uses" in step) return { step, note: undefined };
  const id = typeof step["id"] === "string" ? step["id"] : "?";
  if ("watchers" in step) {
    throw new Error(
      `step ${id}: watchers: on steps is no longer supported; start a watch bound to the quest (arise watch add --quest) or use wait.until / wait.poll; see docs/scripts.md`,
    );
  }
  const explicit = isRaw(step["with"]) ? step["with"] : {};
  const flat = omit(step, [...BASE, "kind"]);
  const options = optionsOf(kind, { ...flat, ...explicit });
  const loop = options["onlyOnLoop"];
  const base = Object.fromEntries(Object.entries(step).filter(([k]) => BASE.has(k) && k !== "with" && k !== "on"));
  const next: Raw = {
    ...base,
    uses: USES[kind] ?? kind,
    with: omit(options, ["onlyOnLoop"]),
    ...(loop === undefined ? {} : { onlyOnLoop: loop }),
    ...("on" in step ? { on: onOf(step["on"]) } : {}),
  };
  return { step: next, note: `step ${id}: kind: ${kind} with flat fields is deprecated, use uses + with (${MIGRATE_HINT})` };
}

function normalizePipeline(raw: Raw): Normalized {
  if (!Array.isArray(raw["steps"])) return { raw, notes: [] };
  const notes: string[] = [];
  const steps = raw["steps"].map((s: unknown) => {
    if (!isRaw(s)) return s;
    const { step, note } = normalizeStep(s);
    if (note !== undefined) notes.push(note);
    return step;
  });
  return { raw: { ...raw, steps }, notes };
}

function normalizeAgent(raw: Raw): Normalized {
  let value = raw;
  const notes: string[] = [];
  if ("tools" in value) {
    const { tools, ...rest } = value;
    const runtimeOptions = isRaw(rest["runtimeOptions"]) ? rest["runtimeOptions"] : {};
    const opencode = isRaw(runtimeOptions["opencode"]) ? runtimeOptions["opencode"] : {};
    value = { ...rest, runtimeOptions: { ...runtimeOptions, opencode: { tools, ...opencode } } };
    notes.push(`tools is deprecated, use runtimeOptions.opencode.tools (${MIGRATE_HINT})`);
  }
  if (!("access" in value)) return { raw: value, notes };
  const { access, ...rest } = value;
  if (access !== "read-only" && access !== "worktree-write") throw new Error("access must be read-only or worktree-write");
  const workspace = access === "worktree-write" ? "write" : "read";
  const current = isRaw(rest["permissions"]) ? rest["permissions"] : {};
  return {
    raw: { ...rest, permissions: { workspace, ...current } },
    notes: [...notes, `access: ${String(access)} is deprecated, use permissions.workspace: ${workspace} (${MIGRATE_HINT})`],
  };
}

function callOf(raw: Raw): Raw {
  const options = omit(raw, ["kind"]);
  switch (raw["kind"]) {
    case "pipeline":
      return { uses: "pipeline.start", with: options };
    case "script":
      return { uses: "script", with: options };
    default:
      return { uses: "agent", with: renamed(options, "bot", "agent") };
  }
}

function normalizeCron(raw: Raw): Normalized {
  if (!isRaw(raw["action"])) return { raw, notes: [] };
  if ("then" in raw) throw new Error("use either then or the deprecated action, not both");
  const { action, ...rest } = raw;
  return { raw: { ...rest, then: callOf(action) }, notes: [`action: { kind } is deprecated, use then: { uses, with } (${MIGRATE_HINT})`] };
}

function hookCall(a: Raw): Raw {
  const filter = "filter" in a ? { filter: a["filter"] } : {};
  if (typeof a["emit"] === "string") {
    const { emit, payloadMap, key } = a;
    return {
      uses: "event.emit",
      with: { event: emit, ...(payloadMap === undefined ? {} : { payloadMap }), ...(key === undefined ? {} : { key }) },
      ...filter,
    };
  }
  if (typeof a["cron"] === "string") return { uses: "cron.run", with: { cron: a["cron"] }, ...filter };
  const options = omit(a, ["filter"]);
  return typeof a["pipeline"] === "string"
    ? { uses: "pipeline.start", with: options, ...filter }
    : { uses: "agent", with: renamed(options, "bot", "agent"), ...filter };
}

function normalizeWebhook(raw: Raw): Normalized {
  const notes: string[] = [];
  let next = raw;
  if ("deliver_only" in next) {
    next = renamed(next, "deliver_only", "deliverOnly");
    notes.push("deliver_only is deprecated, use deliverOnly");
  }
  if (!Array.isArray(next["actions"])) return { raw: next, notes };
  if ("then" in next) throw new Error("use either then or the deprecated actions, not both");
  const { actions, ...rest } = next;
  notes.push(`actions is deprecated, use then: [{ uses, with }] (${MIGRATE_HINT})`);
  return { raw: { ...rest, then: rawList(actions).map(hookCall) }, notes };
}

export function normalizeEntry(kind: string, raw: Raw): Normalized {
  switch (kind) {
    case "agents":
      return normalizeAgent(raw);
    case "pipelines":
      return normalizePipeline(raw);
    case "cron":
      return normalizeCron(raw);
    case "webhooks":
      return normalizeWebhook(raw);
    default:
      return { raw, notes: [] };
  }
}
