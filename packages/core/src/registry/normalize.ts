import { foldAgentTools } from "./agent-tools.js";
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
      `step ${id}: watchers: on steps is no longer supported; start a watch bound to the quest (arise watch add --quest) or use wait.until / wait.watch; see docs/scripts.md`,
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
  const { raw: value, notes } = foldAgentTools(raw);
  if (!("access" in value)) return { raw: value, notes };
  const { access, ...rest } = value;
  if (typeof access !== "string" || !/^(?:read-only|[a-z]+-write)$/.test(access))
    throw new Error("access must be read-only or <scope>-write");
  const workspace = access.endsWith("-write") ? "write" : "read";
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

const LEGACY_TEXT: readonly [string, string][] = [["{{diff}}", "{{repo.diff}}"]];

function legacyText(value: unknown, hits: Set<string>): unknown {
  if (typeof value === "string") {
    let text = value;
    for (const [from, to] of LEGACY_TEXT) {
      if (!text.includes(from)) continue;
      hits.add(`${from} is deprecated, use ${to} (${MIGRATE_HINT})`);
      text = text.replaceAll(from, to);
    }
    return text;
  }
  if (Array.isArray(value)) return value.map((item) => legacyText(item, hits));
  if (isRaw(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, legacyText(item, hits)]));
  return value;
}

function renameKeys(raw: Raw, renames: Record<string, string>, where: string, notes: string[]): Raw {
  let next = raw;
  for (const [from, to] of Object.entries(renames)) {
    if (!(from in next)) continue;
    next = renamed(next, from, to);
    notes.push(`${where}: ${from} is deprecated, use ${to} (${MIGRATE_HINT})`);
  }
  return next;
}

const RULE_KEYS = { commit: "checkpoint" };
const REACT_KEYS = { commit: "checkpoint", push: "publish" };

function ruleOf(raw: unknown, where: string, notes: string[]): unknown {
  return isRaw(raw) ? renameKeys(raw, RULE_KEYS, where, notes) : raw;
}

function onKeys(raw: unknown, id: string, notes: string[]): unknown {
  if (!isRaw(raw)) return raw;
  return Object.fromEntries(Object.entries(raw).map(([key, rule]) => [key, ruleOf(rule, `step ${id} on.${key}`, notes)]));
}

function waitWith(options: Raw, id: string, notes: string[]): Raw {
  let next = options;
  if (Array.isArray(next["react"])) {
    const react = next["react"].map((rule) => (isRaw(rule) ? renameKeys(rule, REACT_KEYS, `step ${id} react`, notes) : rule));
    next = { ...next, react };
  }
  if (!isRaw(next["poll"]) || "watch" in next) return next;
  const poll = next["poll"];
  const uses = typeof poll["probe"] === "string" ? poll["probe"] : "";
  notes.push(`step ${id}: poll is deprecated, use watch: { uses, with, every } (${MIGRATE_HINT})`);
  return omit({ ...next, watch: { uses, with: isRaw(poll["with"]) ? poll["with"] : {}, every: poll["every"] } }, ["poll"]);
}

function withKeys(uses: unknown, options: unknown, id: string, notes: string[]): unknown {
  if (!isRaw(options)) return options;
  if (uses === "agent") return renameKeys(options, RULE_KEYS, `step ${id}`, notes);
  if (uses === "wait") return waitWith(options, id, notes);
  return options;
}

function stepKeys(step: unknown, notes: string[]): unknown {
  if (!isRaw(step)) return step;
  const id = typeof step["id"] === "string" ? step["id"] : "?";
  const next = "on" in step ? { ...step, on: onKeys(step["on"], id, notes) } : step;
  return "with" in next ? { ...next, with: withKeys(next["uses"], next["with"], id, notes) } : next;
}

function legacyPipeline(normalized: Normalized): Normalized {
  const steps = normalized.raw["steps"];
  const notes = [...normalized.notes];
  const stepped = Array.isArray(steps) ? { ...normalized.raw, steps: steps.map((step) => stepKeys(step, notes)) } : normalized.raw;
  const hits = new Set<string>();
  const raw = legacyText(stepped, hits);
  return { raw: isRaw(raw) ? raw : stepped, notes: [...notes, ...hits] };
}

function legacyTextOnly(normalized: Normalized): Normalized {
  const hits = new Set<string>();
  const raw = legacyText(normalized.raw, hits);
  return { raw: isRaw(raw) ? raw : normalized.raw, notes: [...normalized.notes, ...hits] };
}

const LEGACY_MODULE_KEYS = ["integrations", "extensions"];

function mergeModules(sections: unknown[]): Raw {
  const merged: Raw = {};
  for (const section of sections) {
    if (!isRaw(section)) continue;
    for (const [id, cfg] of Object.entries(section)) {
      const prev = merged[id];
      merged[id] = isRaw(cfg) && isRaw(prev) ? { ...prev, ...cfg } : cfg;
    }
  }
  return merged;
}

function normalizeModules(raw: Raw, notes: string[]): Raw {
  const legacy = LEGACY_MODULE_KEYS.filter((key) => isRaw(raw[key]));
  if (legacy.length === 0) return raw;
  for (const key of legacy) notes.push(`${key}: is deprecated, use modules (${MIGRATE_HINT})`);
  const modules = mergeModules([...legacy.map((key) => raw[key]), raw["modules"]]);
  return { ...omit(raw, [...legacy, "modules"]), modules };
}

function normalizeWorkspace(raw: Raw, notes: string[]): Raw {
  const workspace = raw["workspace"];
  if (!isRaw(workspace) || !("baseBranch" in workspace)) return raw;
  return { ...raw, workspace: renameKeys(workspace, { baseBranch: "base" }, "workspace", notes) };
}

export function normalizeConfig(raw: Raw): Normalized {
  const notes: string[] = [];
  return { raw: normalizeWorkspace(normalizeModules(raw, notes), notes), notes };
}

export function normalizeEntry(kind: string, raw: Raw): Normalized {
  switch (kind) {
    case "agents":
      return normalizeAgent(raw);
    case "pipelines":
      return legacyPipeline(normalizePipeline(raw));
    case "cron":
      return legacyTextOnly(normalizeCron(raw));
    case "webhooks":
      return legacyTextOnly(normalizeWebhook(raw));
    case "triggers":
      return legacyTextOnly({ raw, notes: [] });
    default:
      return legacyTextOnly({ raw, notes: [] });
  }
}
