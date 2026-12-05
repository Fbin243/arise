import { readFileSync } from "node:fs";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { repeatFlagValues } from "./script-command.js";

type Resolve = (prefix: string) => Promise<string>;

const questArg = { id: { type: "positional", required: true, description: "quest id" } } as const;
const stepArg = { ...questArg, step: { type: "positional", required: true, description: "step id" } } as const;

export function parseFactFlags(values: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pair of values) {
    const at = pair.indexOf("=");
    if (at < 1) throw new Error(`--set expects KEY=JSON, got "${pair}"`);
    const raw = pair.slice(at + 1);
    try {
      out[pair.slice(0, at)] = JSON.parse(raw);
    } catch {
      out[pair.slice(0, at)] = raw;
    }
  }
  return out;
}

function factsFromFile(path: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`${path} must hold a JSON object`);
  return parsed as Record<string, unknown>;
}

function stepCommand(client: AriseApi, resolve: Resolve) {
  return defineCommand({
    meta: { name: "step", description: "Control one step of a quest" },
    subCommands: {
      retry: defineCommand({
        meta: { name: "retry", description: "Run a step again and continue from it" },
        args: stepArg,
        async run({ args }) {
          await client.retryStep(await resolve(String(args.id)), String(args.step));
          console.log("ok");
        },
      }),
      skip: defineCommand({
        meta: { name: "skip", description: "Mark a step successful without running it" },
        args: { ...stepArg, reason: { type: "string", description: "why it is skipped (recorded on the timeline)" } },
        async run({ args }) {
          await client.skipStep(
            await resolve(String(args["id"])),
            String(args["step"]),
            typeof args["reason"] === "string" ? args["reason"] : "",
          );
          console.log("ok");
        },
      }),
      goto: defineCommand({
        meta: { name: "goto", description: "Reset a step and everything after it, then continue from it" },
        args: { ...stepArg, text: { type: "string", description: "guidance handed to the step" } },
        async run({ args }) {
          await client.gotoStep(
            await resolve(String(args["id"])),
            String(args["step"]),
            typeof args["text"] === "string" && args["text"] !== "" ? args["text"] : undefined,
          );
          console.log("ok");
        },
      }),
    },
  });
}

function factsCommand(client: AriseApi, resolve: Resolve) {
  return defineCommand({
    meta: { name: "facts", description: "Show or edit the facts of a quest" },
    args: {
      ...questArg,
      set: { type: "string", description: "KEY=JSON, repeatable; KEY=null removes a fact" },
      file: { type: "string", description: "JSON file with the facts to apply" },
      replace: { type: "boolean", description: "with --file: remove facts that are not in the file" },
    },
    async run({ args, rawArgs }) {
      const file = typeof args.file === "string" && args.file !== "" ? args.file : undefined;
      const replace = args.replace === true;
      if (replace && file === undefined) throw new Error("--replace requires --file");
      const id = await resolve(String(args.id));
      const sets = repeatFlagValues(rawArgs, "set", { file: { type: "string" } });
      if (sets.length === 0 && file === undefined) {
        console.log(JSON.stringify((await client.quest(id)).facts, null, 2));
        return;
      }
      const facts = { ...(file === undefined ? {} : factsFromFile(file)), ...parseFactFlags(sets) };
      const r = await client.editFacts(id, facts, replace);
      console.log(r.changed.length === 0 ? "no changes" : r.changed.join(", "));
    },
  });
}

export function recoveryCommands(client: AriseApi, resolve: Resolve) {
  return {
    retry: defineCommand({
      meta: { name: "retry", description: "Re-arise a quest from the step that failed or was interrupted" },
      args: { ...questArg, "from-start": { type: "boolean", description: "restart the whole pipeline instead" } },
      async run({ args }) {
        await client.retry(await resolve(String(args.id)), args["from-start"] === true);
        console.log("ok");
      },
    }),
    interrupt: defineCommand({
      meta: { name: "interrupt", description: "Abort the step a quest is running now (it ends as a timeout)" },
      args: { ...questArg, reason: { type: "string", description: "recorded as the timeout reason" } },
      async run({ args }) {
        const r = await client.interrupt(await resolve(String(args.id)), typeof args.reason === "string" ? args.reason : undefined);
        console.log(r.interrupted ? "interrupted" : "nothing was running");
      },
    }),
    pause: defineCommand({
      meta: { name: "pause", description: "Pause a quest: abort the running step and freeze its clock until you resume it" },
      args: { ...questArg, reason: { type: "string", description: "recorded as the pause note" } },
      async run({ args }) {
        await client.pause(await resolve(String(args.id)), typeof args.reason === "string" ? args.reason : undefined);
        console.log("paused");
      },
    }),
    unpause: defineCommand({
      meta: { name: "unpause", description: "Resume a paused quest from where it stopped" },
      args: questArg,
      async run({ args }) {
        await client.unpause(await resolve(String(args.id)));
        console.log("ok");
      },
    }),
    step: stepCommand(client, resolve),
    facts: factsCommand(client, resolve),
  };
}
