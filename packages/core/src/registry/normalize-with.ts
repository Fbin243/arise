import { MIGRATE_HINT, type Raw, Unsupported, isRaw, omit, renameKeys, secondsText } from "./normalize-support.js";
import { z } from "zod";
import { exprProblem } from "../expr/expr.js";

const LegacyRefSchema = z
  .object({
    event: z.string().min(1),
    match: z.record(z.unknown()).default({}),
    if: z.string().optional(),
  })
  .strict()
  .superRefine((ref, ctx) => {
    if (ref.if === undefined) return;
    const problem = exprProblem(ref.if);
    if (problem !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["if"], message: problem });
  });

const RULE_KEYS = { commit: "checkpoint" };

function refOf(ref: unknown, id: string, notes: string[]): unknown {
  if (!isRaw(ref) || !("if" in ref)) return ref;
  const cond = ref["if"];
  if (!isRaw(cond)) return ref;
  const match = isRaw(ref["match"]) ? ref["match"] : {};
  notes.push(`step ${id}: until/failOn if: { field: value } is deprecated, use match (${MIGRATE_HINT})`);
  return { ...omit(ref, ["if"]), match: { ...cond, ...match } };
}

function triggersOf(value: unknown, at: { id: string; field: string; outcome: string; notes: string[] }): Raw[] {
  const list = Array.isArray(value) ? value : [value];
  const resolve = { uses: "wait.resolve", with: { outcome: at.outcome } };
  return list.map((ref) => {
    const parsed = LegacyRefSchema.safeParse(refOf(ref, at.id, at.notes));
    if (!parsed.success)
      throw new Unsupported(
        `step ${at.id}: cannot migrate ${at.field}: ${parsed.error.message}; use triggers: [{ when, match/if, then: { uses: wait.resolve, with: { outcome: ${at.outcome} } } }]`,
        ["steps", at.id, "with", at.field],
      );
    if (parsed.data.if !== undefined && Object.keys(parsed.data.match).length > 0) {
      throw new Unsupported(`step ${at.id}: ${at.field} combines match and if; move the combined condition into a Trigger filter script`, [
        "steps",
        at.id,
        "with",
        at.field,
      ]);
    }
    return {
      when: parsed.data.event,
      ...(Object.keys(parsed.data.match).length === 0 ? {} : { match: parsed.data.match }),
      ...(parsed.data.if === undefined ? {} : { if: parsed.data.if }),
      ["then"]: resolve,
    };
  });
}

function waitWith(options: Raw, id: string, notes: string[]): Raw {
  if ("react" in options) {
    throw new Unsupported(
      `step ${id}: wait.react was removed in configVersion 2; add a scoped trigger calling wait.resolve with outcome: fail, an explicit repair step and on.fail { goto }; automatic conversion cannot preserve reaction ordering and loop limits (see docs/config.md)`,
      ["steps", id, "with", "react"],
    );
  }
  return selectorWith(pollWith(options, id, notes), id, notes);
}

function pollWith(options: Raw, id: string, notes: string[]): Raw {
  let next = options;
  if (isRaw(next["poll"]) && !("watch" in next)) {
    const poll = next["poll"];
    const uses = typeof poll["probe"] === "string" ? poll["probe"] : "";
    notes.push(`step ${id}: poll is deprecated, use watch: { uses, with, every } (${MIGRATE_HINT})`);
    next = omit(
      {
        ...next,
        watch: { uses, with: isRaw(poll["with"]) ? poll["with"] : {}, ...(poll["every"] === undefined ? {} : { every: poll["every"] }) },
      },
      ["poll"],
    );
  }
  return next;
}

function selectorWith(options: Raw, id: string, notes: string[]): Raw {
  let next = options;
  if ("until" in next || "failOn" in next) {
    if (!("until" in next) || (Array.isArray(next["until"]) && next["until"].length === 0)) {
      throw new Unsupported(`step ${id}: legacy wait requires a non-empty until selector; declare scoped triggers explicitly`, [
        "steps",
        id,
        "with",
        "until",
      ]);
    }
    if ("triggers" in next) throw new Unsupported(`step ${id}: do not mix legacy wait selectors with triggers`, ["steps", id, "with"]);
    const triggers = [
      ...("until" in next ? triggersOf(next["until"], { id, field: "until", outcome: "success", notes }) : []),
      ...("failOn" in next ? triggersOf(next["failOn"], { id, field: "failOn", outcome: "fail", notes }) : []),
    ];
    notes.push(`step ${id}: until/failOn are deprecated; use scoped triggers calling wait.resolve (${MIGRATE_HINT})`);
    next = { ...omit(next, ["until", "failOn"]), triggers };
  }
  return next;
}

function scriptWith(options: Raw, id: string, notes: string[]): Raw {
  let next = options;
  const sec = next["timeoutSec"];
  if (typeof sec === "number") {
    next = { ...omit(next, ["timeoutSec"]), timeout: secondsText(sec) };
    notes.push(`step ${id}: timeoutSec is deprecated, use timeout: ${secondsText(sec)} (${MIGRATE_HINT})`);
  }
  const env = next["env"];
  if (isRaw(env) && Object.values(env).some((v) => typeof v !== "string" || !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(v))) {
    throw new Unsupported(
      `step ${id}: env values must be \${NAME} references to environment variables; literal values are not configuration`,
      ["steps", id, "with", "env"],
    );
  }
  return next;
}

function emitWith(options: Raw, id: string, notes: string[]): Raw {
  const map = options["payloadMap"];
  if (!isRaw(map)) return options;
  const payload = Object.fromEntries(Object.entries(map).map(([key, path]) => [key, `{{ ${String(path)} }}`]));
  notes.push(`${id}: payloadMap is deprecated, use payload with {{ field }} lookups (${MIGRATE_HINT})`);
  return { ...omit(options, ["payloadMap"]), payload };
}

export function normalizeWith(uses: unknown, options: Raw, id: string, notes: string[]): Raw {
  switch (uses) {
    case "agent": {
      if ("verdict" in options) {
        throw new Unsupported(
          `step ${id}: agent verdict (a regex over free text) was removed in configVersion 2; declare outputs: { approved: boolean } and route with on.revise.when (see docs/config.md)`,
          ["steps", id, "with", "verdict"],
        );
      }
      return renameKeys(options, RULE_KEYS, `step ${id}`, notes);
    }
    case "wait":
      return waitWith(options, id, notes);
    case "script":
      return scriptWith(options, id, notes);
    case "event.emit":
      return emitWith(options, id, notes);
    case "approval":
    case "channel.send":
      return renameKeys(options, { text: "message" }, `step ${id}`, notes);
    default:
      return options;
  }
}
