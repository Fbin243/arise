import { afterEach, expect, test } from "bun:test";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { dialogueCommand, questPageCommands } from "./page-command.js";
import { runOutput } from "./output.js";

const log = console.log;
afterEach(() => {
  console.log = log;
  process.exitCode = 0;
});

test("page commands forward exact budgets and preserve native continuation metadata", async () => {
  const urls: URL[] = [];
  const output: string[] = [];
  console.log = (line: string) => output.push(line);
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: async (input) => {
      urls.push(new URL(String(input)));
      return Response.json({ items: [], next: "q-002", truncated: true, examined: 3, scanLimit: 3, searchMode: "candidate-window" });
    },
  });
  const commands = questPageCommands(client);
  await runOutput(true, () => runCommand(commands.page, { rawArgs: ["--limit", "2", "--q", "rare", "--after", "q-000", "--repo", "r"] }));
  expect(urls[0]?.pathname).toBe("/api/quest-summaries");
  expect(urls[0]?.searchParams.get("limit")).toBe("2");
  expect(urls[0]?.searchParams.get("q")).toBe("rare");
  expect(JSON.parse(output[0] ?? "")).toMatchObject({ data: { items: [], next: "q-002", truncated: true } });
});

test("exact transcript, identity and dialogue reads do not enumerate other sessions or quests", async () => {
  const urls: URL[] = [];
  console.log = () => undefined;
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: async (input) => {
      urls.push(new URL(String(input)));
      return Response.json({ id: "exact-id" });
    },
  });
  const commands = questPageCommands(client);
  await runCommand(commands.resolve, { rawArgs: ["prefix"] });
  await runCommand(commands["transcript-page"], {
    rawArgs: ["exact-id", "--session", "exact-session", "--limit", "4", "--max-bytes", "2048", "--deadline", "500", "--cursor", "opaque"],
  });
  await runCommand(dialogueCommand(client), { rawArgs: ["get", "dialogue-id"] });
  expect(urls.map((url) => url.pathname)).toEqual([
    "/api/quest-identities/prefix",
    "/api/quests/exact-id/transcript-page",
    "/api/agents/ask/dialogue-id",
  ]);
  expect(urls[1]?.searchParams.get("limit")).toBe("4");
  expect(urls[1]?.searchParams.get("deadlineMs")).toBe("500");
  expect(urls[1]?.searchParams.get("sessionId")).toBe("exact-session");
  await expect(runCommand(commands.page, { rawArgs: ["--limit", "201"] })).rejects.toThrow("1..200");
  await expect(runCommand(commands["transcript-page"], { rawArgs: ["q", "--session", "s", "--max-bytes", "2"] })).rejects.toThrow(
    "1024..262144",
  );
  expect(urls).toHaveLength(3);
});
