import { unwrap } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { recordResult } from "./output.js";

function print(value: unknown): void {
  recordResult(value);
  console.log(JSON.stringify(value));
}

export function chatCommand(client: AriseApi, resolve: (prefix: string) => Promise<string>) {
  const route = client.hc.api.quests[":id"].chat;
  const args = {
    id: { type: "positional", required: true, description: "Quest ID or unique prefix" },
    step: { type: "string", description: "Agent step; defaults to the most recent agent step" },
  } as const;
  return defineCommand({
    meta: { name: "chat", description: "Discuss with a step's existing agent session without rerunning the pipeline" },
    subCommands: {
      send: defineCommand({
        meta: { name: "send", description: "Send a message into the step's existing agent session" },
        args: { ...args, text: { type: "positional", required: true, description: "Message to the agent" } },
        async run({ args: input }) {
          print(await unwrap(route.$post({ param: { id: await resolve(input.id) }, json: { step: input.step, text: input.text } })));
        },
      }),
      apply: defineCommand({
        meta: { name: "apply", description: "Re-emit step outputs after discussion, keeping the approval gate waiting" },
        args,
        async run({ args: input }) {
          print(await unwrap(route.apply.$post({ param: { id: await resolve(input.id) }, json: { step: input.step } })));
        },
      }),
      history: defineCommand({
        meta: { name: "history", description: "Read the latest 50 chat events or an older page" },
        args: { ...args, before: { type: "string", description: "Cursor returned by the previous page" } },
        async run({ args: input }) {
          print(
            await unwrap(
              route.$get({
                param: { id: await resolve(input.id) },
                query: { step: input.step, ...(input.before === undefined ? {} : { before: input.before }) },
              }),
            ),
          );
        },
      }),
    },
  });
}
