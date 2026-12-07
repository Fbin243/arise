import { unwrap } from "@arise/client";
import { type SubCommandsDef, defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { readInput } from "./input.js";
import { recordResult } from "./output.js";
import { requestInput } from "./request-input.js";
import { questControlCommands } from "./control-command.js";
import { questPageCommands } from "./page-command.js";
import { questWorkdirCommands } from "./workdir-command.js";

export function questDispatchCommands(client: AriseApi): SubCommandsDef {
  return {
    ...questSurfaceCommands(client),
    ...questControlCommands(client),
    ...questPageCommands(client),
    ...questWorkdirCommands(client),
  };
}

function questSubmitCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "submit", description: "Submit the full request contract" },
    args: { input: { type: "string", required: true, description: "JSON file or - for stdin" } },
    async run({ args }) {
      const body = requestInput(await readInput(args.input));
      const result = await unwrap(client.hc.api.requests.$post({ json: body }));
      recordResult(result);
      console.log(JSON.stringify(result));
    },
  });
}

function questSurfaceCommands(client: AriseApi): SubCommandsDef {
  const api = client.hc.api;
  const id = { type: "positional", required: true, description: "Exact full quest id" } as const;
  return {
    submit: questSubmitCommand(client),
    doctor: defineCommand({
      meta: { name: "doctor", description: "Start a scoped recovery doctor for a stuck quest" },
      args: { id },
      async run({ args }) {
        const result = await unwrap(api.quests[":id"].doctor.$post({ param: { id: args.id } }));
        recordResult(result);
        console.log(JSON.stringify(result));
      },
    }),
    activity: defineCommand({
      meta: { name: "activity", description: "Read bounded quest activity" },
      args: { id, limit: { type: "string", default: "100", description: "Maximum 1–200 items" } },
      async run({ args }) {
        const result = await unwrap(api.quests[":id"].activity.$get({ param: { id: args.id }, query: { limit: args.limit } }));
        recordResult(result);
        console.log(JSON.stringify(result));
      },
    }),
    ...questReads(client),
  };
}

function questReads(client: AriseApi) {
  const id = { type: "positional", required: true, description: "Exact full quest id" } as const;
  const api = client.hc.api.quests[":id"];
  const reads = {
    steps: (value: string) => unwrap(api.steps.$get({ param: { id: value } })),
    timeline: (value: string) => unwrap(api.timeline.$get({ param: { id: value } })),
    transcript: (value: string) => unwrap(api.transcript.$get({ param: { id: value } })),
  };
  return Object.fromEntries(
    Object.entries(reads).map(([name, read]) => [
      name,
      defineCommand({
        meta: { name, description: `Read quest ${name}` },
        args: { id },
        async run({ args }) {
          const result = await read(args.id);
          recordResult(result);
          console.log(JSON.stringify(result));
        },
      }),
    ]),
  );
}
