import { unwrap } from "@arise/client";
import { type SubCommandsDef, defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { signalOperation } from "./approval-policy.js";
import { objectValue, readInput } from "./input.js";
import { CliError, recordResult, requirePrivateConfirmation } from "./output.js";

type Args = Record<string, unknown>;
type Signal = Parameters<AriseApi["hc"]["api"]["quests"][":id"]["signal"]["$post"]>[0]["json"];

export function controlText(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new CliError("INVALID_INPUT", `${label} must be nonempty`);
  return value;
}

export function controlKeys(value: Args, allowed: readonly string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new CliError("INVALID_INPUT", "Unexpected input field");
}

export function controlSafety(args: Args): void {
  for (const key of ["confirm", "approve", "yes"]) {
    if (args[key] !== undefined) throw new CliError("INVALID_INPUT", "Approval cannot be supplied as a flag");
  }
}

export function controlRepo(args: Args): { repo?: string } {
  return args["repo"] === undefined ? {} : { repo: controlText(args["repo"], "--repo") };
}

export function controlScope(args: Args): { scope: "user" | "project"; repo?: string } {
  const scope = args["scope"];
  const repo = controlRepo(args);
  if (scope !== "user" && scope !== "project") throw new CliError("INVALID_INPUT", "--scope must be user or project");
  if (scope === "user" && repo.repo !== undefined) throw new CliError("INVALID_INPUT", "User scope cannot select a repo");
  if (scope === "project" && repo.repo === undefined) throw new CliError("INVALID_INPUT", "Project scope requires --repo");
  return { scope, ...repo };
}

export function controlResult(result: unknown): void {
  recordResult(result);
  console.log(JSON.stringify(result));
}

function optionalString(value: Args, key: string): void {
  if (value[key] !== undefined && typeof value[key] !== "string") throw new CliError("INVALID_INPUT", `${key} must be a string`);
}

function signalInput(value: Args, id: string): Signal {
  const kind = value["kind"];
  const quest = value["quest"] === undefined ? {} : { quest: controlText(value["quest"], "quest") };
  if (quest.quest !== undefined && quest.quest !== id) throw new CliError("INVALID_INPUT", "Signal quest must match the exact target");
  if (kind === "decide") {
    controlKeys(value, ["kind", "choice", "note", "quest"]);
    optionalString(value, "note");
    return {
      kind,
      choice: controlText(value["choice"], "choice"),
      ...quest,
      ...(value["note"] === undefined ? {} : { note: String(value["note"]) }),
    };
  }
  if (kind === "message") {
    controlKeys(value, ["kind", "text", "quest"]);
    return { kind, text: controlText(value["text"], "text"), ...quest };
  }
  if (kind === "resume") {
    controlKeys(value, ["kind", "quest"]);
    return { kind, ...quest };
  }
  if (kind === "stop") {
    controlKeys(value, ["kind", "reason", "quest"]);
    optionalString(value, "reason");
    return { kind, ...quest, ...(value["reason"] === undefined ? {} : { reason: String(value["reason"]) }) };
  }
  throw new CliError("INVALID_INPUT", "Signal kind must be decide, message, resume or stop");
}

const questId = { type: "positional", required: true, description: "Exact full quest ID" } as const;
const session = { type: "string", required: true, description: "Exact session ID" } as const;
const input = { type: "string", required: true, description: "Full JSON request file or - for stdin" } as const;

export function questControlCommands(client: AriseApi): SubCommandsDef {
  const forms = client.hc.api.quests[":id"].sessions[":session"].forms;
  return {
    forms: defineCommand({
      meta: { name: "forms", description: "List or answer exact runtime forms" },
      subCommands: {
        list: defineCommand({
          args: { id: questId, session },
          async run({ args }) {
            controlSafety(args);
            const param = { id: controlText(args.id, "quest"), session: controlText(args.session, "session") };
            controlResult(await unwrap(forms.$get({ param })));
          },
        }),
        reply: defineCommand({
          args: { id: questId, session, form: { type: "string", required: true, description: "Exact form ID" }, input },
          async run({ args }) {
            controlSafety(args);
            const param = {
              id: controlText(args.id, "quest"),
              session: controlText(args.session, "session"),
              form: controlText(args.form, "form"),
            };
            const value = await readInput(args.input);
            controlKeys(value, ["answer"]);
            const json = { answer: objectValue(value["answer"]) };
            await requirePrivateConfirmation("quest_form_reply", { param, json });
            controlResult(await unwrap(forms[":form"].reply.$post({ param, json })));
          },
        }),
      },
    }),
    signal: defineCommand({
      meta: { name: "signal", description: "Send a validated signal to an exact quest" },
      args: { id: questId, input },
      async run({ args }) {
        controlSafety(args);
        const param = { id: controlText(args.id, "quest") };
        const json = signalInput(await readInput(args.input), param.id);
        if (json.kind !== "stop") await requirePrivateConfirmation(signalOperation(json), { param, json }, client);
        controlResult(await unwrap(client.hc.api.quests[":id"].signal.$post({ param, json })));
      },
    }),
  };
}
