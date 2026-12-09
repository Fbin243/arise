import { unwrap } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { recordResult } from "./output.js";

function print(value: unknown): void {
  recordResult(value);
  console.log(JSON.stringify(value));
}

const idArg = { id: { type: "positional", required: true, description: "Chat ID" } } as const;

export function chatsCommand(client: AriseApi) {
  const chats = client.hc.api.chats;
  const chat = chats[":id"];
  return defineCommand({
    meta: { name: "chats", description: "Talk to an agent in sessions that belong to no pipeline" },
    subCommands: {
      list: defineCommand({
        meta: { name: "list", description: "List chats, newest first" },
        args: { quest: { type: "string", description: "Only chats about this quest" } },
        async run({ args }) {
          print(await unwrap(chats.$get({ query: args.quest === undefined ? {} : { quest: args.quest } })));
        },
      }),
      new: defineCommand({
        meta: { name: "new", description: "Start a chat, optionally with a first message" },
        args: {
          text: { type: "positional", required: false, description: "First message" },
          agent: { type: "string", description: "Agent to talk to (default arise)" },
          quest: { type: "string", description: "Quest the chat is about" },
          title: { type: "string", description: "Title shown in the chat list" },
        },
        async run({ args }) {
          print(await unwrap(chats.$post({ json: { text: args.text, agent: args.agent, quest: args.quest, title: args.title } })));
        },
      }),
      show: defineCommand({
        meta: { name: "show", description: "Show a chat and its latest messages" },
        args: { ...idArg, before: { type: "string", description: "Only messages older than this message id" } },
        async run({ args }) {
          print(await unwrap(chat.$get({ param: { id: args.id }, query: args.before === undefined ? {} : { before: args.before } })));
        },
      }),
      send: defineCommand({
        meta: { name: "send", description: "Send a message; it queues behind a running turn" },
        args: { ...idArg, text: { type: "positional", required: true, description: "Message to the agent" } },
        async run({ args }) {
          print(await unwrap(chat.messages.$post({ param: { id: args.id }, json: { text: args.text } })));
        },
      }),
      interrupt: defineCommand({
        meta: { name: "interrupt", description: "Abort the running turn and keep the chat open" },
        args: idArg,
        async run({ args }) {
          print(await unwrap(chat.interrupt.$post({ param: { id: args.id } })));
        },
      }),
      stop: defineCommand({
        meta: { name: "stop", description: "Abort the running turn, drop queued messages and close the chat" },
        args: idArg,
        async run({ args }) {
          print(await unwrap(chat.stop.$post({ param: { id: args.id } })));
        },
      }),
      delete: defineCommand({
        meta: { name: "delete", description: "Delete a chat and its messages" },
        args: idArg,
        async run({ args }) {
          print(await unwrap(chat.$delete({ param: { id: args.id } })));
        },
      }),
      transcript: defineCommand({
        meta: { name: "transcript", description: "Read the full agent transcript: reasoning, tool calls and replies" },
        args: idArg,
        async run({ args }) {
          print(await unwrap(chat.transcript.$get({ param: { id: args.id } })));
        },
      }),
    },
  });
}
