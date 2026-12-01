import { expect, test } from "bun:test";
import { semanticsFixture, semanticWrite } from "./fixtures/agent-semantics.js";
import { workflowCli, workflowObject } from "./fixtures/agent-workflow.js";

test("native watches persist encoded nested params and destinations across stop/resume, reset and expiration", async () => {
  const ctx = await semanticsFixture();
  try {
    await semanticWrite(ctx, "arise_script_file_save", "script_file_save", {
      scope: "user",
      id: "watch-fixture.sh",
      content: `printf '%s' '{"state":{"values":[false,0,"",null,{},[]]},"done":true}'`,
      executable: false,
    });
    await semanticWrite(ctx, "arise_definition_save", "definition_save", {
      scope: "user",
      kind: "watchers",
      id: "fixture",
      value: { run: "watch-fixture.sh", every: "1h", params: { type: "object", properties: { nested: { type: "string" } } } },
    });
    const params = { nested: { values: [false, 0, "", null, {}, []] } };
    const added = await semanticWrite(ctx, "arise_watch_add", "watch_add", {
      watcher: "fixture",
      origin: "agent",
      params,
      ttlMin: 1,
      deliver: ["local", "local"],
    });
    const watch = workflowObject(added["watch"]);
    const id = watch["id"];
    if (typeof id !== "string") throw new Error("Missing native watch");
    const cli = await workflowCli(ctx.fixture, ["watch", "get", id]);
    expect(cli.code).toBe(0);
    expect(JSON.parse(cli.stdout)).toMatchObject({
      data: { id, params: { nested: JSON.stringify(params.nested) }, deliver: ["local", "local"] },
    });
    expect(await ctx.data("arise_watch_get", { id })).toMatchObject({
      id,
      params: { nested: JSON.stringify(params.nested) },
      deliver: ["local", "local"],
      status: "active",
    });
    expect(await semanticWrite(ctx, "arise_watch_run", "watch_run", { id })).toMatchObject({ ok: true, run: { status: "done" } });
    expect(await ctx.data("arise_watch_get", { id })).toMatchObject({ status: "stopped", state: { values: [false, 0, "", null, {}, []] } });
    await ctx.restart();
    expect(await ctx.data("arise_watch_get", { id })).toMatchObject({
      status: "stopped",
      state: { values: [false, 0, "", null, {}, []] },
      params: { nested: JSON.stringify(params.nested) },
      deliver: ["local", "local"],
    });
    expect(await semanticWrite(ctx, "arise_watch_resume", "watch_resume", { id, ttlMin: 1 })).toMatchObject({
      watch: { status: "active", params: { nested: JSON.stringify(params.nested) }, deliver: ["local", "local"] },
    });
    expect(await semanticWrite(ctx, "arise_watch_reset", "watch_reset", { id })).toMatchObject({ watch: { state: {} } });
    const expiring = await semanticWrite(ctx, "arise_watch_add", "watch_add", {
      watcher: "fixture",
      origin: "agent",
      params: { nested: { expires: false } },
      ttlMin: 0.00001,
      deliver: ["local", "local"],
    });
    const expiringId = workflowObject(expiring["watch"])["id"];
    if (typeof expiringId !== "string") throw new Error("Missing expiring watch");
    let expired = await ctx.data("arise_watch_get", { id: expiringId });
    const deadline = Date.now() + 5000;
    while (expired["status"] !== "expired" && Date.now() < deadline) {
      await Bun.sleep(50);
      expired = await ctx.data("arise_watch_get", { id: expiringId });
    }
    expect(expired).toMatchObject({ status: "expired", params: { nested: '{"expires":false}' }, deliver: ["local", "local"] });
    const history = await ctx.data("arise_watch_history", { id });
    expect(history["runs"]).toEqual(expect.arrayContaining([expect.objectContaining({ status: "done" })]));
    expect(await semanticWrite(ctx, "arise_watch_remove", "watch_remove", { id })).toMatchObject({ ok: true });
    expect(await semanticWrite(ctx, "arise_watch_remove", "watch_remove", { id: expiringId })).toMatchObject({ ok: true });
    expect((await ctx.client.callTool({ name: "arise_watch_get", arguments: { id } })).isError).toBe(true);
    expect(await ctx.data("arise_channel_result_list")).toEqual({});
  } finally {
    await ctx.close();
  }
}, 30000);
