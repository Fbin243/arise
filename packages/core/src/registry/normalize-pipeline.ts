import { STEP_BASE_KEYS } from "./step-keys.js";
import {
  MIGRATE_HINT,
  type Normalized,
  type Raw,
  Unsupported,
  isRaw,
  minutesText,
  omit,
  renameKeys,
  renamed,
  secondsText,
  stepRef,
} from "./normalize-support.js";
import { normalizeWith } from "./normalize-with.js";

const BASE = new Set<string>(STEP_BASE_KEYS);
const RULE_KEYS = { commit: "checkpoint" };

const USES: Record<string, string> = { shell: "script", notify: "channel.send" };

function optionsOf(kind: string, flat: Raw): Raw {
  const named = renamed(flat, "bot", "agent");
  return kind === "shell" ? renamed(named, "run", "shell") : named;
}

function onOf(v: unknown): unknown {
  if (!isRaw(v) || !("changes" in v)) return v;
  const { changes, ...rest } = v;
  return "revise" in rest ? rest : { ...rest, revise: changes };
}

export function normalizeStep(step: Raw): { step: Raw; note: string | undefined } {
  const kind = step["kind"];
  if (typeof kind !== "string" || "uses" in step) return { step, note: undefined };
  const id = typeof step["id"] === "string" ? step["id"] : "?";
  if ("watchers" in step) {
    throw new Unsupported(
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

const DURATIONS: ReadonlyArray<readonly [string, string]> = [
  ["timeoutMin", "timeout"],
  ["idleMin", "idle"],
  ["maxWaitMin", "maxWait"],
  ["remindMin", "remind"],
];

function durations(step: Raw, id: string, notes: string[]): Raw {
  let next = step;
  for (const [from, to] of DURATIONS) {
    const value = next[from];
    if (typeof value !== "number") continue;
    next = { ...omit(next, [from]), [to]: minutesText(value) };
    notes.push(`step ${id}: ${from} is deprecated, use ${to}: ${minutesText(value)} (${MIGRATE_HINT})`);
  }
  const retry = next["retry"];
  if (isRaw(retry) && Array.isArray(retry["backoffSec"])) {
    const list = retry["backoffSec"].filter((n): n is number => typeof n === "number").map(secondsText);
    next = { ...next, retry: { ...omit(retry, ["backoffSec"]), backoff: list } };
    notes.push(`step ${id}: retry.backoffSec is deprecated, use retry.backoff (${MIGRATE_HINT})`);
  }
  return next;
}

function ruleOf(raw: unknown, where: string, notes: string[]): unknown {
  return isRaw(raw) ? renameKeys(raw, RULE_KEYS, where, notes) : raw;
}

function onKeys(raw: unknown, id: string, notes: string[]): unknown {
  if (!isRaw(raw)) return raw;
  const modern = onOf(raw);
  if (!isRaw(modern)) return modern;
  if (modern !== raw) notes.push(`step ${id}: on.changes is deprecated, use on.revise (${MIGRATE_HINT})`);
  return Object.fromEntries(Object.entries(modern).map(([key, rule]) => [key, ruleOf(rule, `step ${id} on.${key}`, notes)]));
}

function onlyOnLoop(step: Raw, byId: Map<string, Raw>, id: string, notes: string[]): Raw {
  const flag = step["onlyOnLoop"];
  if (flag === undefined) return step;
  const rest = omit(step, ["onlyOnLoop"]);
  if (flag !== true) return rest;
  const needs = Array.isArray(step["needs"]) ? step["needs"].filter((n): n is string => typeof n === "string") : [];
  const upstream = needs.filter((n) => byId.get(n)?.["onlyOnLoop"] === true).map((n) => `${stepRef(n)}.state == 'succeeded'`);
  const guard = ["input.given == true", ...upstream].join(" || ");
  notes.push(`step ${id}: onlyOnLoop is deprecated, use when: "${guard}" (${MIGRATE_HINT})`);
  return typeof rest["when"] === "string" ? { ...rest, when: `(${guard}) && (${rest["when"]})` } : { ...rest, when: guard };
}

const DIFF_MARKS = ["{{diff}}", "{{repo.diff}}"];

function mentionsDiff(value: unknown): boolean {
  if (value === undefined) return false;
  return DIFF_MARKS.some((mark) => JSON.stringify(value).includes(mark));
}

function swapDiff(value: unknown, ref: string): unknown {
  if (typeof value === "string") return DIFF_MARKS.reduce((text, mark) => text.replaceAll(mark, ref), value);
  if (Array.isArray(value)) return value.map((item) => swapDiff(item, ref));
  if (isRaw(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swapDiff(item, ref)]));
  return value;
}

function freeId(base: string, taken: Set<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${String(n)}`;
  taken.add(id);
  return id;
}

function insertDiffSteps(steps: Raw[], notes: string[]): Raw[] {
  const taken = new Set(steps.map((s) => (typeof s["id"] === "string" ? s["id"] : "")));
  const out: Raw[] = [];
  for (const step of steps) {
    if (!mentionsDiff(step["with"])) {
      out.push(step);
      continue;
    }
    const id = typeof step["id"] === "string" ? step["id"] : "step";
    const diffId = freeId(`${id}-diff`, taken);
    const path = `steps.${diffId}.outputs.diff`;
    const ref = `{{ ${path} }}`;
    out.push({
      id: diffId,
      uses: "repo.diff",
      ...(typeof step["stage"] === "string" ? { stage: step["stage"] } : {}),
      needs: Array.isArray(step["needs"]) ? step["needs"] : [],
    });
    out.push({ ...step, needs: [diffId], with: swapDiff(step["with"], ref) });
    notes.push(`step ${id}: {{diff}} is deprecated, a repo.diff step (${diffId}) now provides {{ ${path} }} (${MIGRATE_HINT})`);
  }
  return out;
}

function limitsOf(raw: unknown, notes: string[]): unknown {
  if (!isRaw(raw)) return raw;
  return renameKeys(raw, { maxFixLoops: "maxLoops", maxCostPerQuestUsd: "maxCostUsd" }, "limits", notes);
}

export function normalizePipeline(raw: Raw): Normalized {
  const notes: string[] = [];
  if (!Array.isArray(raw["steps"])) return { raw, notes };
  const shaped = raw["steps"].map((s: unknown) => {
    if (!isRaw(s)) return s;
    const { step, note } = normalizeStep(s);
    if (note !== undefined) notes.push(note);
    return step;
  });
  const byId = new Map(shaped.filter(isRaw).map((s) => [typeof s["id"] === "string" ? s["id"] : "", s]));
  const converted = shaped.map((s) => {
    if (!isRaw(s)) return s;
    const id = typeof s["id"] === "string" ? s["id"] : "?";
    let step = durations(s, id, notes);
    if ("on" in step) step = { ...step, on: onKeys(step["on"], id, notes) };
    if (isRaw(step["with"])) step = { ...step, with: normalizeWith(step["uses"], step["with"], id, notes) };
    return onlyOnLoop(step, byId, id, notes);
  });
  const steps = insertDiffSteps(converted.filter(isRaw), notes);
  const limits = "limits" in raw ? { limits: limitsOf(raw["limits"], notes) } : {};
  return { raw: { ...raw, ...limits, steps: converted.every(isRaw) ? steps : converted }, notes };
}
