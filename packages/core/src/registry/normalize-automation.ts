import { foldAgentTools } from "./agent-tools.js";
import { normalizeWith } from "./normalize-with.js";
import {
  MIGRATE_HINT,
  type Normalized,
  type Raw,
  Unsupported,
  isRaw,
  minutesText,
  omit,
  rawList,
  renameKeys,
  renamed,
  secondsText,
} from "./normalize-support.js";

export function normalizeAgent(raw: Raw): Normalized {
  const { raw: value, notes } = foldAgentTools(raw);
  if (!("access" in value)) return { raw: value, notes };
  const { access, ...rest } = value;
  if (typeof access !== "string" || !/^(?:read-only|[a-z]+-write)$/.test(access)) {
    throw new Unsupported("access must be read-only or <scope>-write", ["access"]);
  }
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

function thenWith(then: unknown, id: string, notes: string[]): unknown {
  if (!isRaw(then) || !isRaw(then["with"])) return then;
  return { ...then, with: normalizeWith(then["uses"], then["with"], id, notes) };
}

function withThen(raw: Raw, value: unknown): Raw {
  return { ...raw, ["then"]: value };
}

export function normalizeCron(raw: Raw): Normalized {
  const notes: string[] = [];
  let next = raw;
  if (isRaw(next["action"])) {
    if ("then" in next) throw new Unsupported("use either then or the deprecated action, not both", ["action"]);
    const { action, ...rest } = next;
    next = withThen(rest, callOf(action as Raw));
    notes.push(`action: { kind } is deprecated, use then: { uses, with } (${MIGRATE_HINT})`);
  }
  if ("then" in next) next = withThen(next, thenWith(next["then"], "then", notes));
  const ttl = next["ttlMin"];
  if (typeof ttl === "number") {
    next = { ...omit(next, ["ttlMin"]), expires: minutesText(ttl) };
    notes.push(`ttlMin is deprecated, use expires: ${minutesText(ttl)} (${MIGRATE_HINT})`);
  }
  return { raw: next, notes };
}

function hookCall(a: Raw): Raw {
  const rename = "filter" in a ? { match: a["filter"] } : {};
  if (typeof a["emit"] === "string") {
    const { emit, payloadMap, key } = a;
    const payload = isRaw(payloadMap)
      ? { payload: Object.fromEntries(Object.entries(payloadMap).map(([k, p]) => [k, `{{ ${String(p)} }}`])) }
      : {};
    return { uses: "event.emit", with: { event: emit, ...payload, ...(key === undefined ? {} : { key }) }, ...rename };
  }
  if (typeof a["cron"] === "string") return { uses: "cron.run", with: { cron: a["cron"] }, ...rename };
  const options = omit(a, ["filter"]);
  return typeof a["pipeline"] === "string"
    ? { uses: "pipeline.start", with: options, ...rename }
    : { uses: "agent", with: renamed(options, "bot", "agent"), ...rename };
}

function singleBraces(text: string): string {
  return text.replace(/(?<!\{)\{([A-Za-z_][A-Za-z0-9_.-]*)\}(?!\})/g, "{{ $1 }}");
}

function braced(value: unknown): unknown {
  if (typeof value === "string") return singleBraces(value);
  if (Array.isArray(value)) return value.map(braced);
  if (isRaw(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, braced(v)]));
  return value;
}

function secretName(secret: unknown): unknown {
  if (typeof secret !== "string") return secret;
  const ref = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(secret.trim());
  return ref === null ? secret.trim() : ref[1];
}

const HOST_A = `${"git"}${"hub"}`;
const HOST_B = `${"git"}${"lab"}`;

const SCHEMES: Record<string, { header: string; prefix: string; event?: string; delivery?: string }> = {
  [HOST_A]: { header: "x-hub-signature-256", prefix: "sha256=", event: `x-${HOST_A}-event`, delivery: `x-${HOST_A}-delivery` },
  generic: { header: "x-signature", prefix: "sha256=" },
};

function verifyFromSignature(raw: Raw, notes: string[]): Raw {
  const scheme = raw["signature"];
  if (typeof scheme !== "string") return raw;
  const secret = secretName(raw["secret"]);
  const rest = omit(raw, ["signature", "signatureHeader", "signaturePrefix", "secret"]);
  notes.push(`signature: ${scheme} is deprecated, use verify (${MIGRATE_HINT})`);
  if (scheme === "none") return rest;
  const header = typeof raw["signatureHeader"] === "string" ? raw["signatureHeader"] : undefined;
  if (scheme === HOST_B) {
    return {
      ...rest,
      verify: { token: { secret, header: header ?? `x-${HOST_B}-token` } },
      eventHeader: rest["eventHeader"] ?? `x-${HOST_B}-event`,
    };
  }
  const preset = SCHEMES[scheme];
  const prefix =
    typeof raw["signaturePrefix"] === "string" && raw["signaturePrefix"] !== "" ? raw["signaturePrefix"] : (preset?.prefix ?? "");
  return {
    ...rest,
    verify: { "hmac-sha256": { secret, header: header ?? preset?.header ?? "x-signature", prefix } },
    ...(preset?.event === undefined || "eventHeader" in rest ? {} : { eventHeader: preset.event }),
    ...(preset?.delivery === undefined || "deliveryHeader" in rest ? {} : { deliveryHeader: preset.delivery }),
  };
}

function verifyFromProvider(raw: Raw): Raw {
  const verify = raw["verify"];
  if (!isRaw(verify) || typeof verify["provider"] !== "string") return raw;
  if ("secret" in raw) return { ...omit(raw, ["secret"]), verify: { ...verify, secret: secretName(raw["secret"]) } };
  return raw;
}

function verifyFromKind(raw: Raw, notes: string[]): Raw {
  const verify = raw["verify"];
  if (!isRaw(verify) || verify["kind"] !== "hmac-sha256") return raw;
  notes.push(`verify: { kind: hmac-sha256 } is deprecated, use verify: { hmac-sha256: { secret, header } } (${MIGRATE_HINT})`);
  return {
    ...omit(raw, ["secret"]),
    verify: { "hmac-sha256": { secret: secretName(raw["secret"]), header: verify["header"], prefix: verify["prefix"] ?? "" } },
  };
}

function transformToParser(raw: Raw, notes: string[]): Raw {
  const transform = raw["transform"];
  if (transform === undefined) return raw;
  if ("parser" in raw) {
    throw new Unsupported("transform and parser cannot be combined in configVersion 2; keep one parser (a script or a provider id)", [
      "transform",
    ]);
  }
  const run = typeof transform === "string" || !isRaw(transform) ? transform : transform["run"];
  if (typeof run !== "string" || (isRaw(transform) && (Array.isArray(transform["args"]) ? transform["args"].length > 0 : false))) {
    throw new Unsupported("transform with args or env cannot be converted; write the logic as a parser: script", ["transform"]);
  }
  notes.push(`transform is deprecated, use parser: ${run} (${MIGRATE_HINT})`);
  return { ...omit(raw, ["transform"]), parser: run };
}

function coalesceOf(raw: Raw, notes: string[]): Raw {
  const c = raw["coalesce"];
  if (!isRaw(c) || !("windowSec" in c || "maxWaitSec" in c)) return raw;
  const { windowSec, maxWaitSec, ...rest } = c;
  const next: Raw = { ...rest };
  if (typeof windowSec === "number") next["window"] = secondsText(windowSec);
  if (typeof maxWaitSec === "number") next["maxWait"] = secondsText(maxWaitSec);
  notes.push(`coalesce.windowSec is deprecated, use coalesce.window (${MIGRATE_HINT})`);
  return { ...raw, coalesce: next };
}

export function normalizeWebhook(raw: Raw): Normalized {
  const notes: string[] = [];
  let next = raw;
  if ("deliver_only" in next) {
    next = renamed(next, "deliver_only", "deliverOnly");
    notes.push("deliver_only is deprecated, use deliverOnly");
  }
  if (Array.isArray(next["actions"])) {
    if ("then" in next) throw new Unsupported("use either then or the deprecated actions, not both", ["actions"]);
    const { actions, ...rest } = next;
    notes.push(`actions is deprecated, use then: [{ uses, with }] (${MIGRATE_HINT})`);
    next = withThen(rest, rawList(actions).map(hookCall));
  }
  next = verifyFromKind(verifyFromProvider(verifyFromSignature(next, notes)), notes);
  next = transformToParser(next, notes);
  next = coalesceOf(next, notes);
  if ("filter" in next) next = renameKeys(next, { filter: "match" }, "webhook", notes);
  if (typeof next["rateLimitPerMin"] === "number") {
    next = { ...omit(next, ["rateLimitPerMin"]), rateLimit: `${String(next["rateLimitPerMin"])}/min` };
    notes.push(`rateLimitPerMin is deprecated, use rateLimit (${MIGRATE_HINT})`);
  }
  if (Array.isArray(next["then"])) {
    next = withThen(
      next,
      next["then"].map((t) => {
        if (!isRaw(t)) return t;
        const renamedThen = "filter" in t ? renamed(t, "filter", "match") : t;
        return thenWith(renamedThen, "then", notes);
      }),
    );
  }
  const before = JSON.stringify(next);
  const converted = braced(next);
  if (JSON.stringify(converted) !== before) notes.push(`{name} placeholders are deprecated, use {{ name }} (${MIGRATE_HINT})`);
  return { raw: converted as Raw, notes };
}

function pathCondition(text: string): string {
  return `event.${text} == true`;
}

function scalarMatch(value: Raw): Raw | undefined {
  const entries = Object.entries(value);
  return entries.every(([, v]) => ["string", "number", "boolean"].includes(typeof v)) ? value : undefined;
}

export function normalizeTrigger(raw: Raw): Normalized {
  const notes: string[] = [];
  let next = raw;
  const cond = next["if"];
  if (isRaw(cond)) {
    const match = scalarMatch(cond);
    if (match === undefined)
      throw new Unsupported("if: { field: value } only supports string, number or boolean values; use an expression", ["if"]);
    next = { ...omit(next, ["if"]), match };
    notes.push(`if: { field: value } is deprecated, use match (${MIGRATE_HINT})`);
  } else if (typeof cond === "string" && /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(cond.trim()) && !cond.includes(" ")) {
    const expression = pathCondition(cond.trim());
    next = { ...next, if: expression };
    notes.push(`if: ${cond} (a bare field path) is deprecated, use if: "${expression}" (${MIGRATE_HINT})`);
  }
  if ("then" in next) next = withThen(next, thenWith(next["then"], "then", notes));
  if (typeof next["rateLimit"] === "string") {
    const m = /^(\d+)\s*\/\s*([smh])$/i.exec(next["rateLimit"].trim());
    if (m !== null)
      next = { ...next, rateLimit: `${m[1] ?? ""}/${(m[2] ?? "m").toLowerCase() === "m" ? "min" : (m[2] ?? "").toLowerCase()}` };
  }
  return { raw: next, notes };
}

export function normalizeChannel(raw: Raw): Normalized {
  const notes: string[] = [];
  let next = raw;
  if ("run" in next && !("send" in next)) {
    next = renamed(next, "run", "send");
    notes.push(`run is deprecated, use send (${MIGRATE_HINT})`);
  }
  const sec = next["timeoutSec"];
  if (typeof sec === "number") {
    next = { ...omit(next, ["timeoutSec"]), timeout: secondsText(sec) };
    notes.push(`timeoutSec is deprecated, use timeout (${MIGRATE_HINT})`);
  }
  const env = next["env"];
  if (isRaw(env) && Object.values(env).some((v) => typeof v !== "string" || !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(v))) {
    throw new Unsupported("env values must be $" + "{NAME} references to environment variables; literal values are not configuration", [
      "env",
    ]);
  }
  return { raw: next, notes };
}

export function normalizeGuardrail(raw: Raw): Normalized {
  const notes: string[] = [];
  let next = raw;
  if ("points" in next) {
    next = renamed(next, "points", "on");
    notes.push(`points is deprecated, use on (${MIGRATE_HINT})`);
  }
  const sec = next["timeoutSec"];
  if (typeof sec === "number") {
    next = { ...omit(next, ["timeoutSec"]), timeout: secondsText(sec) };
    notes.push(`timeoutSec is deprecated, use timeout (${MIGRATE_HINT})`);
  }
  return { raw: next, notes };
}

export function normalizeAction(raw: Raw): Normalized {
  const notes: string[] = [];
  let next = raw;
  if ("options" in next && !("with" in next)) {
    next = renamed(next, "options", "with");
    notes.push(`options is deprecated, use with (${MIGRATE_HINT})`);
  }
  const sec = next["timeoutSec"];
  if (typeof sec === "number") {
    next = { ...omit(next, ["timeoutSec"]), timeout: secondsText(sec) };
    notes.push(`timeoutSec is deprecated, use timeout (${MIGRATE_HINT})`);
  }
  return { raw: next, notes };
}

export function normalizeWatcher(raw: Raw): Normalized {
  const notes: string[] = [];
  let next = raw;
  const ttl = next["ttlMin"];
  if (typeof ttl === "number") {
    next = { ...omit(next, ["ttlMin"]), expires: minutesText(ttl) };
    notes.push(`ttlMin is deprecated, use expires (${MIGRATE_HINT})`);
  }
  const params = next["params"];
  if (isRaw(params) && params["type"] !== "object") {
    next = { ...next, params: { type: "object", properties: params } };
    notes.push(`params as a map of names is deprecated, use a JSON Schema object (${MIGRATE_HINT})`);
  }
  if ("then" in next) next = withThen(next, thenWith(next["then"], "then", notes));
  return { raw: next, notes };
}
