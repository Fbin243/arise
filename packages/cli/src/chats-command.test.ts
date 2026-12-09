import { afterEach, expect, test } from "bun:test";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { chatsCommand } from "./chats-command.js";

const log = console.log;
afterEach(() => {
  console.log = log;
});

test("chats drive every chat route over HTTP only", async () => {
  const requests: { method: string; url: string; body: unknown }[] = [];
  console.log = () => undefined;
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: (input, init) => {
      requests.push({
        method: init?.method ?? "GET",
        url: String(input),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return Promise.resolve(Response.json({ ok: true }));
    },
  });
  const command = chatsCommand(client);
  await runCommand(command, { rawArgs: ["list", "--quest", "q1"] });
  await runCommand(command, { rawArgs: ["list"] });
  await runCommand(command, { rawArgs: ["new", "hello", "--agent", "arise", "--quest", "q1"] });
  await runCommand(command, { rawArgs: ["show", "c1", "--before", "9"] });
  await runCommand(command, { rawArgs: ["show", "c1"] });
  await runCommand(command, { rawArgs: ["send", "c1", "more"] });
  await runCommand(command, { rawArgs: ["interrupt", "c1"] });
  await runCommand(command, { rawArgs: ["stop", "c1"] });
  await runCommand(command, { rawArgs: ["delete", "c1"] });
  await runCommand(command, { rawArgs: ["transcript", "c1"] });
  expect(requests.map((r) => `${r.method} ${new URL(r.url).pathname}${new URL(r.url).search}`)).toEqual([
    "GET /api/chats?quest=q1",
    "GET /api/chats",
    "POST /api/chats",
    "GET /api/chats/c1?before=9",
    "GET /api/chats/c1",
    "POST /api/chats/c1/messages",
    "POST /api/chats/c1/interrupt",
    "POST /api/chats/c1/stop",
    "DELETE /api/chats/c1",
    "GET /api/chats/c1/transcript",
  ]);
  expect(requests[2]?.body).toEqual({ text: "hello", agent: "arise", quest: "q1" });
  expect(requests[5]?.body).toEqual({ text: "more" });
});
