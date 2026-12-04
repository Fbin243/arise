import { unwrap } from "@arise/client";
import { defineCommand, type SubCommandsDef } from "citty";
import type { AriseApi } from "./api.js";
import { recordResult } from "./output.js";

const id = { type: "positional", required: true, description: "Exact full quest id" } as const;

function print(value: unknown): void {
  recordResult(value);
  console.log(JSON.stringify(value));
}

export function workdirExtraCommands(client: AriseApi): SubCommandsDef {
  const api = client.hc.api.quests[":id"].workdir;
  return {
    ranges: defineCommand({
      args: { id },
      async run({ args }) {
        print(await unwrap(api.ranges.$get({ param: { id: args.id } })));
      },
    }),
    patch: defineCommand({
      args: {
        id,
        path: { type: "string", description: "Optional file path" },
        range: { type: "string", description: "Recorded step range id" },
      },
      async run({ args }) {
        print(await unwrap(api.patch.$get({ param: { id: args.id }, query: { path: args.path, range: args.range } })));
      },
    }),
    editor: defineCommand({
      args: { id, path: { type: "string", required: true, description: "File path for a VS Code deep link" } },
      async run({ args }) {
        print(await unwrap(api.editor.$post({ param: { id: args.id }, json: { path: args.path } })));
      },
    }),
  };
}
