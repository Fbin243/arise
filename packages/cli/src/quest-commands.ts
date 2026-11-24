import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";

export function questCommands(client: AriseApi, resolve: (prefix: string) => Promise<string>) {
  const id = { type: "positional", required: true, description: "quest id" } as const;
  return {
    decide: defineCommand({
      meta: { name: "decide", description: "Submit a choice to a waiting quest" },
      args: {
        id,
        choice: { type: "positional", required: true, description: "decision choice" },
        note: { type: "string", description: "optional decision note" },
      },
      async run({ args }) {
        await client.decide(await resolve(args.id), args.choice, args.note);
        console.log("ok");
      },
    }),
    message: defineCommand({
      meta: { name: "message", description: "Send guidance to a quest" },
      args: { id, text: { type: "positional", required: true, description: "message text" } },
      async run({ args }) {
        await client.message(await resolve(args.id), args.text);
        console.log("ok");
      },
    }),
    restart: defineCommand({
      meta: { name: "restart", description: "Restart a quest from its failed step or the beginning" },
      args: { id, "from-start": { type: "boolean", description: "restart the whole pipeline" } },
      async run({ args }) {
        await client.restart(await resolve(args.id), args["from-start"] === true);
        console.log("ok");
      },
    }),
  };
}
