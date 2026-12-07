import { afterEach, expect, test } from "bun:test";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { chatCommand } from "./chat-command.js";

const log = console.log;
afterEach(() => {
  console.log = log;
});

test("chat sends a message, applies outputs and pages history using HTTP only", async () => {
  const requests: { url: string; body: unknown }[] = [];
  console.log = () => undefined;
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: (input, init) => {
      requests.push({ url: String(input), body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      return Promise.resolve(Response.json({ request: "turn", state: "queued" }));
    },
  });
  const command = chatCommand(client, (prefix) => Promise.resolve(`${prefix}-full`));
  await runCommand(command, { rawArgs: ["send", "q", "why?", "--step", "build"] });
  await runCommand(command, { rawArgs: ["apply", "q", "--step", "build"] });
  await runCommand(command, { rawArgs: ["history", "q", "--before", "12"] });
  expect(requests.map((req) => new URL(req.url).pathname)).toEqual([
    "/api/quests/q-full/chat",
    "/api/quests/q-full/chat/apply",
    "/api/quests/q-full/chat",
  ]);
  expect(requests[0]?.body).toEqual({ step: "build", text: "why?" });
  expect(requests[1]?.body).toEqual({ step: "build" });
  expect(new URL(requests[2]?.url ?? "http://localhost").searchParams.get("before")).toBe("12");
});
