import { afterEach, expect, spyOn, test } from "bun:test";
import { ApiError } from "@arise/client";
import { AriseApi } from "./api.js";
import { outputClient, recordResult, runOutput } from "./output.js";

afterEach(() => {
  process.exitCode = 0;
});

test("JSON output records native data and suppresses human prose", async () => {
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await runOutput(true, async () => {
      recordResult({ id: "entire-long-quest-id", problems: ["warning"] });
      console.log("human prose");
    });
    expect(log.mock.calls).toEqual([['{"data":{"id":"entire-long-quest-id","problems":["warning"]}}']]);
  } finally {
    log.mockRestore();
  }
});

test("structured errors retain API status and confirmation details", async () => {
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await runOutput(true, () => Promise.reject(new ApiError("conflict", 409, [], { needsConfirm: true, reasons: ["dirty"] })));
    const value = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(value.error.httpStatus).toBe(409);
    expect(value.error.reasons).toEqual(["dirty"]);
    expect(process.exitCode).toBe(1);
  } finally {
    log.mockRestore();
  }
});

test("commands run without any confirmation, in JSON mode as well", async () => {
  const calls: string[] = [];
  const client = outputClient(
    new AriseApi({
      fetchImpl: async (request) => {
        calls.push(String(request));
        return Response.json({ ok: true });
      },
    }),
  );
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await client.resume();
    await client.stopAll();
    await client.connectKey("fixture-provider", "fixture-private-key");
    expect(calls).toHaveLength(3);
    await runOutput(true, () => client.resume());
    expect(calls).toHaveLength(4);
    expect(String(log.mock.calls.at(-1)?.[0])).toContain('"data"');
    expect(String(log.mock.calls.at(-1)?.[0])).not.toContain("CONFIRMATION_REQUIRED");
  } finally {
    log.mockRestore();
  }
});

test("legacy private credential errors cannot reflect the submitted secret into diagnostics", async () => {
  const secret = "arbitrary-private-fixture-value";
  const client = outputClient(
    new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: async () => Response.json({ error: secret, problems: [secret] }, { status: 422 }),
    }),
  );
  const failure: unknown = await client.connectKey("fixture-provider", secret).catch((error: unknown) => error);
  expect(failure).toMatchObject({ status: 422, message: "Private credential operation failed" });
  expect(JSON.stringify(failure)).not.toContain(secret);
});
