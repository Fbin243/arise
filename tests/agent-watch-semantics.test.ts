import { expect, test } from "bun:test";
import { type SemanticsFixture, semanticsFixture } from "./fixtures/agent-semantics.js";
import { workflowCli, workflowObject } from "./fixtures/agent-workflow.js";

async function waitForWatchStatus(ctx: SemanticsFixture, id: string, status: "stopped" | "expired") {
  const deadline = Date.now() + 15_000;
  let watch = await ctx.data("arise_watch_get", { id });
  while (watch["status"] !== status && Date.now() < deadline) {
    await Bun.sleep(50);
    watch = await ctx.data("arise_watch_get", { id });
  }
  return watch;
}

test("native watches persist encoded nested params and destinations across stop/resume, reset and expiration", async () => {
  const ctx = await semanticsFixture();
  try {
    await ctx.data("arise_script_file_save", {
      scope: "user",
      id: "watch-fixture.sh",
      content: `case "$ARISE_PARAM_NESTED" in
  '{"expires":false}') printf '%s' '{}' ;;
  *) printf '%s' '{"state":{"values":[false,0,"",null,{},[]]},"done":true}' ;;
esac`,
      executable: false,
    });
    await ctx.data("arise_definition_save", {
      scope: "user",
      kind: "watchers",
      id: "fixture",
      value: { run: "watch-fixture.sh", every: "1h", params: { type: "object", properties: { nested: { type: "string" } } } },
    });
    const params = { nested: { values: [false, 0, "", null, {}, []] } };
    const deliver = ["local", "local"];
    const persisted = { params: { nested: JSON.stringify(params.nested) }, deliver };
    const added = await ctx.data("arise_watch_add", {
      watcher: "fixture",
      origin: "agent",
      params,
      ttlMin: 1,
      deliver,
    });
    const watch = workflowObject(added["watch"]);
    const id = watch["id"];
    if (typeof id !== "string") throw new Error("Missing native watch");
    const cli = await workflowCli(ctx.fixture, ["watch", "get", id]);
    expect(cli.code).toBe(0);
    expect(JSON.parse(cli.stdout)).toMatchObject({ data: { id, ...persisted } });
    expect(await ctx.data("arise_watch_get", { id })).toMatchObject({ id, ...persisted });
    expect(await waitForWatchStatus(ctx, id, "stopped")).toMatchObject({
      status: "stopped",
      lastRun: { status: "done" },
      state: params.nested,
    });
    const initialHistory = await ctx.data("arise_watch_history", { id });
    expect(initialHistory["runs"]).toEqual([expect.objectContaining({ status: "done" })]);
    await ctx.restart();
    expect(await ctx.data("arise_watch_get", { id })).toMatchObject({ status: "stopped", state: params.nested, ...persisted });
    expect(await ctx.data("arise_watch_resume", { id, ttlMin: 1 })).toMatchObject({
      watch: { status: "active", ...persisted },
    });
    expect(await waitForWatchStatus(ctx, id, "stopped")).toMatchObject({ status: "stopped", lastRun: { status: "done" } });
    expect(await ctx.data("arise_watch_reset", { id })).toMatchObject({ watch: { state: {} } });
    expect(await ctx.data("arise_watch_get", { id })).toMatchObject({ state: {} });
    const expiring = await ctx.data("arise_watch_add", {
      watcher: "fixture",
      origin: "agent",
      params: { nested: { expires: false } },
      ttlMin: 0.00001,
      every: "5s",
      deliver,
    });
    const expiringId = workflowObject(expiring["watch"])["id"];
    if (typeof expiringId !== "string") throw new Error("Missing expiring watch");
    expect(await waitForWatchStatus(ctx, expiringId, "expired")).toMatchObject({
      status: "expired",
      params: { nested: '{"expires":false}' },
      deliver,
    });
    const history = await ctx.data("arise_watch_history", { id });
    expect(history["runs"]).toEqual([expect.objectContaining({ status: "done" }), expect.objectContaining({ status: "done" })]);
    expect(await ctx.data("arise_watch_remove", { id })).toMatchObject({ ok: true });
    expect(await ctx.data("arise_watch_remove", { id: expiringId })).toMatchObject({ ok: true });
    expect((await ctx.client.callTool({ name: "arise_watch_get", arguments: { id } })).isError).toBe(true);
    expect(await ctx.data("arise_channel_result_list")).toEqual({});
  } finally {
    await ctx.close();
  }
}, 60_000);
