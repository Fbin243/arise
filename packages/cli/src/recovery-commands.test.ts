import { describe, expect, it, mock, spyOn } from "bun:test";
import { runCommand } from "citty";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AriseApi } from "./api.js";
import { formatDoctor, formatStep } from "./format.js";
import { parseFactFlags, recoveryCommands } from "./recovery-commands.js";

function recorder() {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push({ url, method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
      return new Response(JSON.stringify({ ok: true, changed: ["a"], interrupted: true, status: "ok", checks: [], at: 1 }), {
        status: 200,
      });
    }) as never,
  });
  return { calls, client };
}

describe("recovery client calls", () => {
  it("retries from the failed step by default and from the start on request", async () => {
    const { calls, client } = recorder();
    await client.retry("q1");
    await client.retry("q1", true);
    expect(calls.map((c) => c.body)).toEqual([{}, { fromStart: true }]);
    expect(calls[0]?.url).toBe("http://localhost/api/quests/q1/restart");
  });

  it("controls single steps", async () => {
    const { calls, client } = recorder();
    await client.retryStep("q1", "build");
    await client.skipStep("q1", "build", "by hand");
    await client.gotoStep("q1", "plan", "rethink");
    await client.gotoStep("q1", "plan");
    expect(calls.map((c) => `${c.method} ${c.url.replace("http://localhost/api", "")} ${JSON.stringify(c.body ?? null)}`)).toEqual([
      "POST /quests/q1/steps/build/retry null",
      'POST /quests/q1/steps/build/skip {"reason":"by hand"}',
      'POST /quests/q1/steps/plan/goto {"text":"rethink"}',
      "POST /quests/q1/steps/plan/goto {}",
    ]);
  });

  it("edits facts and interrupts", async () => {
    const { calls, client } = recorder();
    expect((await client.editFacts("q1", { a: 1 }, true)).changed).toEqual(["a"]);
    await client.interrupt("q1", "stuck");
    expect(calls[0]).toMatchObject({
      method: "PUT",
      url: "http://localhost/api/quests/q1/facts",
      body: { facts: { a: 1 }, replace: true },
    });
    expect(calls[1]?.body).toEqual({ reason: "stuck" });
  });
});

describe("facts command", () => {
  it("rejects replacement with an empty file argument before resolving the quest", async () => {
    const { calls, client } = recorder();
    const resolve = mock(async (id: string) => id);
    const { facts } = recoveryCommands(client, resolve);
    await expect(runCommand(facts, { rawArgs: ["q1", "--replace", "--file=", "--set", "a=2"] })).rejects.toThrow(
      "--replace requires --file",
    );
    expect(resolve).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("sends a file-backed replacement with the resolved quest ID and set override", async () => {
    const { calls, client } = recorder();
    const { facts } = recoveryCommands(client, async (prefix) => `${prefix}-full`);
    const dir = mkdtempSync(join(tmpdir(), "arise-facts-"));
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const file = join(dir, "facts.json");
      writeFileSync(file, '{"a":1,"b":true}');
      await runCommand(facts, { rawArgs: ["q1", "--replace", "--file", file, "--set", "a=2"] });
      expect(calls).toEqual([
        {
          method: "PUT",
          url: "http://localhost/api/quests/q1-full/facts",
          body: { facts: { a: 2, b: true }, replace: true },
        },
      ]);
      expect(log).toHaveBeenCalledWith("a");
    } finally {
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("recovery formatting", () => {
  it("parses KEY=JSON flags and falls back to plain text", () => {
    expect(parseFactFlags(["a=1", 'b={"x":true}', "c=hello", "d=null"])).toEqual({ a: 1, b: { x: true }, c: "hello", d: null });
    expect(() => parseFactFlags(["nokey"])).toThrow("KEY=JSON");
  });

  it("formats the doctor report and steps", () => {
    const lines = formatDoctor({
      status: "warn",
      at: 1,
      checks: [
        { id: "disk", label: "Disk", status: "ok", detail: "40 GB free" },
        { id: "watchers", label: "Watchers", status: "warn", detail: "1 unhealthy" },
      ],
    });
    expect(lines[0]).toContain("ok");
    expect(lines[1]).toContain("warn");
    expect(lines.at(-1)).toBe("overall: warn");
    expect(formatStep({ id: "build", status: "running", attempts: 2, detail: null, retries: 1, resumes: 0 })).toContain("retries 1");
  });
});
