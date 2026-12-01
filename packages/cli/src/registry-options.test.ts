import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { registryCommand } from "./registry-command.js";
import { runOutput } from "./output.js";

const calls: URL[] = [];
const document = { id: "pack/agent", value: { system: "fixture instructions", model: "fixture/model" }, source: "user" };
const client = new AriseApi({
  baseUrl: "http://127.0.0.1:12345",
  fetchImpl: (input) => {
    calls.push(new URL(String(input)));
    return Promise.resolve(Response.json(document));
  },
});
const log = spyOn(console, "log").mockImplementation(() => undefined);
afterAll(() => log.mockRestore());
afterEach(() => {
  calls.length = 0;
  log.mockClear();
  process.exitCode = 0;
});

test("agent editor GET preserves the system document field but sends only the supported repo query", async () => {
  await runOutput(true, () => runCommand(registryCommand(client), { rawArgs: ["get", "agents", "pack/agent", "--repo", "/exact/a & b"] }));
  expect(calls[0]?.pathname).toBe("/api/agents/pack%2Fagent");
  expect(Object.fromEntries(calls[0]?.searchParams ?? [])).toEqual({ repo: "/exact/a & b" });
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toEqual({ data: document });
});

test("unsupported system selectors fail rather than silently claiming an ignored server query", async () => {
  for (const kind of ["agents", "skills"]) {
    await expect(runCommand(registryCommand(client), { rawArgs: ["get", kind, "id", "--system"] })).rejects.toThrow(
      "--system is not supported",
    );
  }
  expect(calls).toEqual([]);
});
