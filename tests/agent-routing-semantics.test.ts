import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { semanticsFixture, semanticWrite } from "./fixtures/agent-semantics.js";
import { completedWorkflow, workflowCli, workflowObject } from "./fixtures/agent-workflow.js";

test("native project routing agrees with unattended JSON CLI previews while JSON submissions remain gated", async () => {
  const ctx = await semanticsFixture();
  try {
    const project = join(ctx.fixture.root, "project");
    await mkdir(project);
    expect(Bun.spawnSync(["/usr/bin/git", "-C", project, "init", "-q"], { env: ctx.fixture.env }).exitCode).toBe(0);
    expect(
      Bun.spawnSync(
        [
          "/usr/bin/git",
          "-C",
          project,
          "-c",
          "user.name=Fixture",
          "-c",
          "user.email=fixture@example.invalid",
          "commit",
          "--allow-empty",
          "-qm",
          "fixture",
        ],
        { env: ctx.fixture.env },
      ).exitCode,
    ).toBe(0);
    const added = await semanticWrite(ctx, "arise_repo_add", "repo_add", { path: project });
    const repo = added["id"];
    if (typeof repo !== "string") throw new Error(`Missing registered repo ${JSON.stringify(added)}`);
    for (const id of ["global-fixture", "project-fixture", "explicit-fixture", "channel-fixture"]) {
      expect(
        await semanticWrite(ctx, "arise_registry_save", "registry_pipelines_save", {
          kind: "pipelines",
          id,
          scope: "user",
          value: { steps: [{ id: "record", uses: "facts.set", with: { values: { selected: id } } }] },
        }),
      ).toMatchObject({ ok: true });
    }
    await semanticWrite(ctx, "arise_script_file_save", "script_file_save", {
      scope: "user",
      id: "route-fixture.sh",
      executable: false,
      content: `printf '%s' '{"pipeline":"global-fixture","prompt":"rewritten fixture","facts":{"fromScript":false}}'`,
    });
    await semanticWrite(ctx, "arise_script_file_save", "script_file_save", {
      scope: "user",
      id: "channel-fixture.sh",
      executable: false,
      content: "printf ''",
    });
    expect(
      await semanticWrite(ctx, "arise_registry_save", "registry_channels_save", {
        kind: "channels",
        id: "fixture",
        scope: "user",
        value: { send: "channel-fixture.sh", pipeline: "channel-fixture" },
      }),
    ).toMatchObject({ ok: true });
    const baseline = workflowObject((await ctx.data("arise_config_get", { scope: "user" }))["value"]);
    expect(
      await semanticWrite(ctx, "arise_config_set", "config_set", {
        scope: "user",
        value: {
          ...baseline,
          routes: [
            { id: "scripted", match: { source: "scripted" }, route: "route-fixture.sh" },
            { id: "global", match: { source: "fixture" }, pipeline: "global-fixture" },
            { else: "reject" },
          ],
        },
      }),
    ).toMatchObject({ ok: true });
    expect(
      await semanticWrite(ctx, "arise_config_set", "config_set", {
        scope: "project",
        repo,
        value: { routes: [{ id: "project", match: { source: "fixture" }, pipeline: "project-fixture" }, { else: "reject" }] },
      }),
    ).toMatchObject({ ok: true });
    const cases = [
      { input: {}, pipeline: "global-fixture", route: { by: "static", rule: "global" } },
      { input: { repo }, pipeline: "project-fixture", route: { by: "static", rule: "project" } },
      { input: { repo: project }, pipeline: "project-fixture", route: { by: "static", rule: "project" } },
      {
        input: { repo, pipeline: "explicit-fixture", channel: "fixture" },
        pipeline: "explicit-fixture",
        route: { by: "explicit", rule: "explicit-fixture" },
      },
      { input: { channel: "fixture" }, pipeline: "channel-fixture", route: { by: "channel", rule: "fixture" } },
      { input: { source: "scripted" }, pipeline: "global-fixture", route: { by: "script", rule: "scripted" } },
    ];
    for (const [index, item] of cases.entries()) {
      const input = { text: "route fixture", source: "fixture", ...item.input, facts: { nested: [false, 0, "", null, {}, []] } };
      expect(await semanticWrite(ctx, "arise_route_test", "route_test", input)).toMatchObject({
        ok: true,
        pipeline: item.pipeline,
        route: item.route,
      });
      const path = join(ctx.fixture.root, `route-${index}.json`);
      await writeFile(path, JSON.stringify(input));
      const cli = await workflowCli(ctx.fixture, ["route", "test-input", "--input", path]);
      expect(cli.code).toBe(0);
      expect(JSON.parse(cli.stdout)).toMatchObject({
        data: { ok: true, pipeline: item.pipeline, route: item.route },
      });
      const blocked = await workflowCli(ctx.fixture, ["quest", "submit", "--input", path]);
      expect(blocked.code).toBe(1);
      expect(JSON.parse(blocked.stdout)).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
      const submitted = await semanticWrite(ctx, "arise_request_submit", "request_submit", { ...input, key: `route-${index}` });
      expect(submitted).toMatchObject({ pipeline: item.pipeline, route: item.route });
      const id = submitted["id"];
      if (typeof id !== "string") throw new Error("Missing routed quest");
      const detail = await ctx.data("arise_quest_get", { id });
      expect(detail).toMatchObject({ pipeline: item.pipeline, facts: { nested: input.facts.nested } });
    }
    expect(await semanticWrite(ctx, "arise_route_test", "route_test", { text: "rejected", source: "unmatched", repo })).toMatchObject({
      ok: false,
      action: "reject",
    });
    const missing = { text: "unknown", source: "fixture", repo: "missing-project" };
    ctx.allow("route_test", missing);
    expect((await ctx.client.callTool({ name: "arise_route_test", arguments: missing })).isError).toBe(true);
  } finally {
    await ctx.close();
  }
}, 60000);

test("native facts writes distinguish shallow merge and replacement including empty and falsy JSON", async () => {
  const ctx = await semanticsFixture();
  try {
    await semanticWrite(ctx, "arise_registry_save", "registry_pipelines_save", {
      kind: "pipelines",
      id: "facts-fixture",
      scope: "user",
      value: { steps: [{ id: "record", uses: "facts.set", with: { values: { initial: true } } }] },
    });
    const accepted = await semanticWrite(ctx, "arise_request_submit", "request_submit", {
      text: "facts fixture",
      source: "fixture",
      pipeline: "facts-fixture",
      facts: { keep: 1, nested: { old: true } },
    });
    const id = accepted["id"];
    if (typeof id !== "string") throw new Error("Missing native quest");
    await completedWorkflow(ctx.client, id);
    await semanticWrite(ctx, "arise_quest_facts_set", "quest_facts_set", {
      id,
      facts: { nested: { values: [false, 0, "", null, {}, []] } },
    });
    expect(await ctx.data("arise_quest_get", { id })).toMatchObject({
      facts: { keep: 1, initial: true, nested: { values: [false, 0, "", null, {}, []] } },
    });
    expect(workflowObject((await ctx.data("arise_quest_get", { id }))["facts"])["nested"]).toEqual({
      values: [false, 0, "", null, {}, []],
    });
    await semanticWrite(ctx, "arise_quest_facts_set", "quest_facts_set", { id, facts: { only: false, nil: null }, replace: true });
    expect((await ctx.data("arise_quest_get", { id }))["facts"]).toEqual({ only: false });
    await semanticWrite(ctx, "arise_quest_facts_set", "quest_facts_set", { id, facts: {}, replace: false });
    expect((await ctx.data("arise_quest_get", { id }))["facts"]).toEqual({ only: false });
    await semanticWrite(ctx, "arise_quest_facts_set", "quest_facts_set", { id, facts: {}, replace: true });
    expect((await ctx.data("arise_quest_get", { id }))["facts"]).toEqual({});
  } finally {
    await ctx.close();
  }
}, 30000);
