import { unwrap } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { CliError, recordResult } from "./output.js";

function number(value: string, min: number, max: number): string {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max)
    throw new CliError("INVALID_ARGUMENT", `Expected an integer ${min}..${max}`);
  return String(parsed);
}

function print(data: unknown): void {
  recordResult(data);
  console.log(JSON.stringify(data));
}

export function dialogueCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "dialogue", description: "Read an already submitted agent advice result without another provider call" },
    subCommands: {
      get: defineCommand({
        meta: { name: "get", description: "Read one full dialogue result ID" },
        args: { id: { type: "positional", required: true, description: "Exact dialogue ID, not a quest prefix" } },
        async run({ args }) {
          print(await client.dialogueAnswer(args.id));
        },
      }),
    },
  });
}

export function questPageCommands(client: AriseApi) {
  const api = client.hc.api;
  return {
    page: defineCommand({
      meta: { name: "page", description: "Read a bounded candidate window; continue next even when items is empty" },
      args: {
        limit: { type: "string", default: "100", description: "Candidate count 1..200 plus one lookahead" },
        q: { type: "string", description: "Literal case-insensitive id/title substring in this candidate window" },
        after: { type: "string", description: "Full immutable ID cursor; refresh to discover inserts behind it" },
        repo: { type: "string", description: "Exact stored repository ID filter" },
      },
      async run({ args }) {
        const query = {
          limit: number(args.limit, 1, 200),
          ...(args.q === undefined ? {} : { q: args.q }),
          ...(args.after === undefined ? {} : { after: args.after }),
          ...(args.repo === undefined ? {} : { repo: args.repo }),
        };
        print(await unwrap(api["quest-summaries"].$get({ query })));
      },
    }),
    resolve: defineCommand({
      meta: { name: "resolve", description: "Resolve an exact ID or unique literal prefix using bounded indexed lookup" },
      args: { prefix: { type: "positional", required: true, description: "Exact ID or case-sensitive prefix" } },
      async run({ args }) {
        print(await client.questIdentity(args.prefix));
      },
    }),
    "transcript-page": transcriptPageCommand(client),
  };
}

function transcriptPageCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "transcript-page", description: "Read one authorized session page; upstream storage bounds remain unverified" },
    args: {
      id: { type: "positional", required: true, description: "Exact full quest ID" },
      session: { type: "string", required: true, description: "Exact session ID; no full session discovery" },
      limit: { type: "string", default: "20", description: "Message limit 1..50" },
      "max-bytes": { type: "string", default: "65536", description: "Upstream response byte ceiling 1024..262144" },
      deadline: { type: "string", default: "3000", description: "Deadline milliseconds 100..5000" },
      cursor: { type: "string", description: "Opaque upstream page cursor" },
    },
    async run({ args }) {
      print(
        await unwrap(
          client.hc.api.quests[":id"]["transcript-page"].$get({
            param: { id: args.id },
            query: {
              sessionId: args.session,
              limit: number(args.limit, 1, 50),
              maxBytes: number(args["max-bytes"], 1024, 262144),
              deadlineMs: number(args.deadline, 100, 5000),
              ...(args.cursor === undefined ? {} : { cursor: args.cursor }),
            },
          }),
        ),
      );
    },
  });
}
