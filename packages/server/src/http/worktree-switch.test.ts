import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { setup } from "../app/test-support.js";

test("requires confirmation to switch a clean worktree while a script is running without an agent session", async () => {
  const current = "/wt/proj/arise_current";
  const target = { dir: "/wt/proj/arise_target", ref: "arise/target", head: "2" };
  const { app, dir, engine, fake, rt } = setup({ worktreeDir: current, workdirs: [target] }, undefined, {
    "pipelines/hold.yaml": "steps:\n  - id: held\n    uses: script\n    with: { run: hold.sh }\n",
  });
  const entered = Promise.withResolvers<string>();
  const release = Promise.withResolvers<void>();
  const runScript = fake.ports.script.run;
  fake.ports.script.run = async (args) => {
    entered.resolve(args.cwd);
    await release.promise;
    return await runScript(args);
  };

  try {
    const id = await engine.commands.start(rt.name, "hold the script", { pipeline: "hold" });
    expect(await Promise.race([entered.promise, rt.dispatcher.idle()])).toBe(current);
    expect(rt.pipeline.guarded(id)).toBe(true);
    const { ref, repo_id, session_id, workdir, activity } = engine.store.quests.must(id);
    expect({ repo_id, session_id, workdir, activity }).toEqual({ repo_id: rt.id, session_id: null, workdir: current, activity: "idle" });
    expect(ref).not.toBeNull();
    expect(await fake.ports.repo.dirty(current)).toBe(false);

    const response = await app.request(`/api/quests/${id}/worktree`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: target.ref }),
    });
    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 409,
      body: { needsConfirm: true, reasons: ["quest is running a step"] },
    });
    expect(engine.store.quests.must(id)).toMatchObject({ workdir, ref });
  } finally {
    release.resolve();
    await rt.dispatcher.idle();
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
