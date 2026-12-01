import { expect, test } from "bun:test";
import { semanticsFixture, semanticWrite, type SemanticsFixture } from "./fixtures/agent-semantics.js";

async function script(ctx: SemanticsFixture, id: string, content: string) {
  return semanticWrite(ctx, "arise_script_file_save", "script_file_save", { scope: "user", id, content, executable: false });
}

test("actual safe script processes classify stdout contracts and retain nested falsy input through MCP", async () => {
  const ctx = await semanticsFixture();
  const cases = [
    { id: "silent.sh", content: "printf ''", result: { kind: "silent" } },
    { id: "marker.sh", content: "printf '[SILENT]\\n'", result: { kind: "silent" } },
    { id: "text.sh", content: "printf 'hello 雪\\n'", result: { kind: "text", text: "hello 雪" } },
    { id: "malformed.sh", content: "printf '{broken\\n'", result: { kind: "text", text: "{broken" } },
    { id: "array.sh", content: "printf '[false,0,null]\\n'", result: { kind: "text", text: "[false,0,null]" } },
    {
      id: "object.sh",
      content: 'printf \'%s\' \'{"nested":{"values":[false,0,"",null,{},[]]}}\'',
      result: { kind: "json", value: { nested: { values: [false, 0, "", null, {}, []] } } },
    },
    { id: "failed.sh", content: "printf 'fixture refused' >&2\nexit 7", result: { kind: "failed", detail: "exit 7: fixture refused" } },
    { id: "retry.sh", content: "exit 75", result: { kind: "failed", transient: true } },
    {
      id: "input.sh",
      content: "/bin/cat",
      result: { kind: "json", value: { protocol: 2, kind: "step", nested: [false, 0, "", null, {}, []] } },
    },
  ];
  try {
    for (const item of cases) {
      expect(await script(ctx, item.id, item.content)).toMatchObject({ ok: true });
      const args = { run: item.id, kind: "step", input: { nested: [false, 0, "", null, {}, []] }, timeoutSec: 2 };
      expect(await semanticWrite(ctx, "arise_script_test", "script_test", args)).toMatchObject({
        ok: item.result.kind !== "failed",
        result: item.result,
      });
    }
    await script(ctx, "timeout.sh", "exec /bin/sleep 1");
    expect(
      await semanticWrite(ctx, "arise_script_test", "script_test", {
        run: "timeout.sh",
        kind: "step",
        timeoutSec: 0.02,
      }),
    ).toMatchObject({ ok: false, result: { kind: "failed", timedOut: true } });
    expect(ctx.calls.some((call) => call.path.includes("/providers"))).toBe(false);
  } finally {
    await ctx.close();
  }
}, 30000);

test("safe actual scripted guardrails evaluate allow/block and fail closed for invalid return contracts", async () => {
  const ctx = await semanticsFixture();
  try {
    for (const [index, output, decision] of [
      [0, '{"decision":"allow"}', "allow"],
      [1, '{"decision":"block","reason":"fixture policy"}', "block"],
      [2, '{"decision":"not-a-decision"}', null],
      [3, "plain text", null],
      [4, "", null],
    ] as const) {
      const id = `guard-${index}`;
      await script(ctx, `${id}.sh`, `printf '%s' '${output}'`);
      expect(
        await semanticWrite(ctx, "arise_guardrail_save", "guardrail_save", {
          id,
          scope: "user",
          value: { on: ["beforeStep"], run: `${id}.sh` },
        }),
      ).toMatchObject({ ok: true });
      const args = { id, point: "beforeStep", input: { nested: [false, 0, "", null, {}, []] }, labels: { empty: "" } };
      const result = await semanticWrite(ctx, "arise_guardrail_test", "guardrail_test", args);
      expect(result).toMatchObject(decision === null ? { ok: false } : { ok: true, applies: true, decision: { decision } });
    }
  } finally {
    await ctx.close();
  }
}, 30000);

test("safe actual webhook parser contracts persist native delivery outcomes without external delivery", async () => {
  const ctx = await semanticsFixture();
  const cases = [
    { id: "silent", output: "", outcome: "ignored", events: 0 },
    { id: "ignored", output: '{"ignore":true}', outcome: "ignored", events: 0 },
    { id: "plain", output: "plain", outcome: "ok", events: 0 },
    { id: "object", output: '{"body":{"nested":[false,0,"",null,{},[]]}}', outcome: "ok", events: 0 },
    { id: "event", output: '{"events":[{"name":"custom.parsed","payload":{"nested":[false,0,"",null,{},[]]}}]}', outcome: "ok", events: 1 },
    { id: "bad-event", output: '{"events":[false,{},{"name":""}]}', outcome: "ok", events: 0 },
  ];
  try {
    for (const item of cases) {
      await script(ctx, `${item.id}.sh`, `printf '%s' '${item.output}'`);
      expect(
        await semanticWrite(ctx, "arise_registry_save", "registry_webhooks_save", {
          kind: "webhooks",
          id: item.id,
          scope: "user",
          value: { parser: `${item.id}.sh` },
        }),
      ).toMatchObject({ ok: true });
      expect(
        await semanticWrite(ctx, "arise_webhook_test", "webhook_test", {
          id: item.id,
          payload: { nested: [false, 0, "", null, {}, []] },
          headers: { "x-fixture": false },
        }),
      ).toMatchObject({ outcome: item.outcome, events: item.events });
      expect(await ctx.data("arise_webhook_deliveries", { id: item.id })).toMatchObject({
        deliveries: [{ status: item.outcome, events: item.events }],
      });
    }
  } finally {
    await ctx.close();
  }
}, 30000);
