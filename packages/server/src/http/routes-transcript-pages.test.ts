import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { makeFakePorts } from "@arise/core";
import type { TranscriptPageInput, TranscriptPageResult, TranscriptPagesPort } from "@arise/sdk/ports";
import { createEnv } from "../app/env.js";
import { QuestService } from "../app/quest-service.js";
import { transcriptPageRoutes } from "./routes-transcript-pages.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
});

function setup(port?: TranscriptPagesPort) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "arise-transcript-page-")));
  writeFileSync(join(dir, "config.yaml"), "configVersion: 1\n");
  const fake = makeFakePorts();
  const engine = new QuestService({
    dbPath: ":memory:",
    home: dir,
    stopFile: join(dir, "STOP"),
    ports: fake.ports,
    env: createEnv({}),
    runtimes: () => fake.runtimeRegistry,
  });
  engine.store.quests.insert({ id: "q", title: "test", prompt: "", pipeline: "test", repoId: null, at: 1 });
  engine.store.quests.patch("q", { session_id: "s" });
  const app = new Hono().route(
    "/api",
    transcriptPageRoutes({
      engine,
      transcriptPages: port,
      ownsSession: (quest, session) => quest === "q" && session === "child",
    }),
  );
  cleanups.push(() => {
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { call: (query = "", signal?: AbortSignal) => app.request(`/api/quests/q/transcript-page?${query}`, { signal: signal ?? null }) };
}

const success: TranscriptPageResult = {
  ok: true,
  page: {
    sessionId: "s",
    messages: [],
    nextCursor: null,
    truncated: false,
    completeness: "complete",
    consistency: "live",
    upstreamStorageBound: "unknown",
    upstreamBounded: "contract-only",
    clientVersion: "2.3.2",
    serverVersionPolicy: "2.3.0",
    serverCompatibility: "unverified",
    privacy: "text-only-redacted",
  },
};

test("optional bounded capability fails closed without legacy fallback", async () => {
  const { call } = setup();
  const response = await call("sessionId=s");
  expect(response.status).toBe(501);
  expect(await response.json()).toMatchObject({ code: "transcript_page_unsupported", actionNeeded: expect.any(String) });
  expect(response.headers.get("cache-control")).toBe("no-store");
});

test("validates conservative bounds and exact session ownership before invoking runtime", async () => {
  const inputs: TranscriptPageInput[] = [];
  const { call } = setup({
    transcriptPage: async (value) => {
      inputs.push(value);
      return success;
    },
  });
  for (const query of [
    "",
    "sessionId=s&limit=51",
    "sessionId=s&maxBytes=262145",
    "sessionId=s&deadlineMs=5001",
    "sessionId=s&surprise=1",
  ]) {
    expect((await call(query)).status).toBe(400);
  }
  expect((await call("sessionId=other")).status).toBe(404);
  expect(inputs).toHaveLength(0);
  const response = await call("sessionId=s");
  expect(response.status).toBe(200);
  expect(inputs[0]).toMatchObject({ questId: "q", sessionId: "s", limit: 20, maxBytes: 65536 });
  expect(inputs[0]?.signal).toBeInstanceOf(AbortSignal);
  expect((await call("sessionId=child&limit=1&cursor=opaque")).status).toBe(200);
  expect(inputs[1]?.cursor).toBe("opaque");
});

test("returns unknown continuation for budget overflow and sanitizes thrown private failures", async () => {
  const overflow = setup({ transcriptPage: async () => ({ ok: false, code: "transcript_page_too_large", error: "Byte budget exceeded" }) });
  const response = await overflow.call("sessionId=s");
  expect(response.status).toBe(413);
  expect(await response.json()).toMatchObject({ truncated: true, completeness: "unknown" });
  const failing = setup({
    transcriptPage: async () => {
      throw new Error("password=private-secret");
    },
  });
  const failed = await failing.call("sessionId=s");
  expect(failed.status).toBe(502);
  expect(await failed.text()).not.toContain("private-secret");
});

test("deadline reaches active read without parsing or returning a partial transcript", async () => {
  let aborted = false;
  const { call } = setup({
    transcriptPage: (value) =>
      new Promise((resolve) => {
        value.signal.addEventListener(
          "abort",
          () => {
            aborted = true;
            resolve({ ok: false, code: "transcript_page_cancelled", error: "Read deadline exceeded" });
          },
          { once: true },
        );
      }),
  });
  const response = await call("sessionId=s&deadlineMs=100");
  expect(response.status).toBe(504);
  expect(aborted).toBe(true);
  expect(await response.json()).toMatchObject({ completeness: "unknown", code: "transcript_page_cancelled" });
});

test("HTTP deadline returns even when an optional runtime ignores cancellation", async () => {
  let called = false;
  const { call } = setup({
    transcriptPage: () => {
      return new Promise(() => {
        called = true;
      });
    },
  });
  const response = await call("sessionId=s&deadlineMs=100");
  expect(called).toBe(true);
  expect(response.status).toBe(504);
  expect(await response.json()).toMatchObject({ completeness: "unknown", code: "transcript_page_cancelled" });
});
