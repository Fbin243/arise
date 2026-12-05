import { describe, expect, it } from "bun:test";
import { createGitRepo } from "@arise/builtins";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setup } from "../app/test-support.js";

type Ctx = ReturnType<typeof setup>;

function sh(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });
}

function gitQuest(ctx: Ctx): { id: string; wd: string } {
  const wd = join(ctx.dir, "wd");
  mkdirSync(wd, { recursive: true });
  sh(wd, ["init", "-q", "-b", "main"]);
  writeFileSync(join(wd, "a.txt"), "one\ntwo\nthree\n");
  writeFileSync(join(wd, "keep.txt"), "keep\n");
  sh(wd, ["add", "-A"]);
  sh(wd, ["commit", "-q", "-m", "base"]);
  sh(wd, ["checkout", "-q", "-b", "quest"]);
  writeFileSync(join(wd, "saved.txt"), "saved\n");
  sh(wd, ["add", "-A"]);
  sh(wd, ["commit", "-q", "-m", "saved"]);
  writeFileSync(join(wd, "a.txt"), "one\nTWO\nthree\n");
  writeFileSync(join(wd, "new.txt"), "new\n");
  const id = ctx.engine.life.createQuest(null, "work", "simple");
  ctx.engine.life.setWorkspace(id, wd, {});
  return { id, wd };
}

async function json<T>(r: Response): Promise<T> {
  return (await r.json()) as T;
}

function post(ctx: Ctx, path: string, body: unknown): Promise<Response> {
  return Promise.resolve(
    ctx.app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  );
}

describe("workdir routes", () => {
  it("lists quest changes against the base", async () => {
    const ctx = setup();
    const { id } = gitQuest(ctx);
    const r = await ctx.app.request(`/api/quests/${id}/workdir/changes`);
    expect(r.status).toBe(200);
    expect(r.headers.get("etag")).not.toBeNull();
    const view = await json<{ available: boolean; vcs: boolean; files: { path: string; kind: string; state: string }[] }>(r);
    expect(view.available && view.vcs).toBe(true);
    const byPath = Object.fromEntries(view.files.map((f) => [f.path, f]));
    expect(byPath["saved.txt"]?.state).toBe("saved");
    expect(byPath["a.txt"]?.state).toBe("pending");
    expect(byPath["new.txt"]?.kind).toBe("untracked");
    const again = await ctx.app.request(`/api/quests/${id}/workdir/changes`, { headers: { "if-none-match": r.headers.get("etag") ?? "" } });
    expect(again.status).toBe(304);
  });

  it("reports missing and non-git workdirs", async () => {
    const ctx = setup();
    const none = ctx.engine.life.createQuest(null, "work", "simple");
    expect(await json(await ctx.app.request(`/api/quests/${none}/workdir/changes`))).toEqual({ available: false });
    expect(await json(await ctx.app.request(`/api/quests/${none}/workdir/tree`))).toEqual({ available: false });
    expect((await ctx.app.request(`/api/quests/${none}/workdir/diff?path=a.txt`)).status).toBe(404);
    expect((await ctx.app.request(`/api/quests/${none}/workdir/file?path=a.txt`)).status).toBe(404);
    expect((await ctx.app.request("/api/quests/missing/workdir/changes")).status).toBe(404);
    const plain = join(ctx.dir, "plain");
    mkdirSync(plain);
    writeFileSync(join(plain, "x.txt"), "x");
    const scratch = ctx.engine.life.createQuest(null, "work", "simple");
    ctx.engine.life.setWorkspace(scratch, plain, {});
    expect(await json(await ctx.app.request(`/api/quests/${scratch}/workdir/changes`))).toEqual({
      available: true,
      vcs: false,
      readOnly: false,
    });
    const tree = await json<{ vcs: boolean; entries: { name: string }[] }>(await ctx.app.request(`/api/quests/${scratch}/workdir/tree`));
    expect(tree.vcs).toBe(false);
    expect(tree.entries.map((e) => e.name)).toEqual(["x.txt"]);
    expect((await ctx.app.request(`/api/quests/${scratch}/workdir/file?path=x.txt&rev=head`)).status).toBe(400);
    expect((await ctx.app.request(`/api/quests/${scratch}/workdir/diff?path=x.txt`)).status).toBe(400);
    const file = await json<{ text: string }>(await ctx.app.request(`/api/quests/${scratch}/workdir/file?path=x.txt`));
    expect(file.text).toBe("x");
  });

  it("serves trees, diffs and file contents", async () => {
    const ctx = setup();
    const { id } = gitQuest(ctx);
    const tree = await json<{ path: string; entries: { name: string }[] }>(await ctx.app.request(`/api/quests/${id}/workdir/tree?path=`));
    expect(tree.entries.map((e) => e.name)).toEqual(["a.txt", "keep.txt", "new.txt", "saved.txt"]);
    expect((await ctx.app.request(`/api/quests/${id}/workdir/tree?path=a.txt`)).status).toBe(404);
    const diff = await json<{ hunks: { lines: { kind: string; text: string }[] }[] }>(
      await ctx.app.request(`/api/quests/${id}/workdir/diff?path=a.txt&context=1`),
    );
    expect(diff.hunks[0]?.lines.filter((l) => l.kind === "add").map((l) => l.text)).toEqual(["TWO"]);
    expect((await ctx.app.request(`/api/quests/${id}/workdir/diff?path=a.txt&context=99`)).status).toBe(400);
    const base = await json<{ text: string }>(await ctx.app.request(`/api/quests/${id}/workdir/file?path=a.txt&rev=base`));
    expect(base.text).toBe("one\ntwo\nthree\n");
    const head = await json<{ exists: boolean }>(await ctx.app.request(`/api/quests/${id}/workdir/file?path=new.txt&rev=head`));
    expect(head.exists).toBe(false);
  });

  it("rejects paths outside the workdir", async () => {
    const ctx = setup();
    const { id, wd } = gitQuest(ctx);
    writeFileSync(join(ctx.dir, "secret.txt"), "secret");
    symlinkSync(join(ctx.dir, "secret.txt"), join(wd, "link.txt"));
    for (const path of ["../secret.txt", "/etc/passwd", ".git/config", "link.txt"]) {
      const r = await ctx.app.request(`/api/quests/${id}/workdir/file?path=${encodeURIComponent(path)}`);
      expect(r.status).toBe(400);
    }
    expect((await ctx.app.request(`/api/quests/${id}/workdir/tree?path=..`)).status).toBe(400);
    expect((await post(ctx, `/api/quests/${id}/workdir/revert`, { files: [{ path: "../x" }], to: "head" })).status).toBe(400);
  });

  it("guards restores while the agent runs", async () => {
    const ctx = setup();
    const { id, wd } = gitQuest(ctx);
    ctx.engine.life.setActivity(id, "active");
    const busy = await post(ctx, `/api/quests/${id}/workdir/revert`, { files: [{ path: "a.txt" }], to: "head" });
    expect(busy.status).toBe(409);
    expect(await json(busy)).toMatchObject({ needsPause: true });
    expect((await post(ctx, `/api/quests/${id}/workdir/undo`, { snapshot: "00000000000000-00000000" })).status).toBe(409);
    ctx.engine.store.stepState.setPause(id, { reason: "manual" });
    const ok = await post(ctx, `/api/quests/${id}/workdir/revert`, { files: [{ path: "a.txt" }], to: "head" });
    expect(ok.status).toBe(200);
    expect(readFileSync(join(wd, "a.txt"), "utf8")).toBe("one\ntwo\nthree\n");
  });

  it("restores files with confirmation and undoes the snapshot", async () => {
    const ctx = setup();
    const { id, wd } = gitQuest(ctx);
    const files = [{ path: "new.txt" }, { path: "saved.txt" }];
    const ask = await post(ctx, `/api/quests/${id}/workdir/revert`, { files, to: "base" });
    expect(ask.status).toBe(409);
    expect((await json<{ deletes: string[] }>(ask)).deletes.sort()).toEqual(["new.txt", "saved.txt"]);
    const done = await json<{ snapshot: string; paths: string[] }>(
      await post(ctx, `/api/quests/${id}/workdir/revert`, { files, to: "base", confirm: true }),
    );
    expect(existsSync(join(wd, "new.txt")) || existsSync(join(wd, "saved.txt"))).toBe(false);
    const listed = await json<{ snapshots: { id: string }[] }>(await ctx.app.request(`/api/quests/${id}/workdir/snapshots`));
    expect(listed.snapshots.map((s) => s.id)).toEqual([done.snapshot]);
    expect(ctx.engine.store.questEvents.list(id).some((e) => e.kind === "workdir.restored")).toBe(true);
    const undo = await post(ctx, `/api/quests/${id}/workdir/undo`, { snapshot: done.snapshot });
    expect(undo.status).toBe(200);
    expect(readFileSync(join(wd, "new.txt"), "utf8")).toBe("new\n");
    expect((await post(ctx, `/api/quests/${id}/workdir/undo`, { snapshot: done.snapshot })).status).toBe(404);
    expect((await post(ctx, `/api/quests/${id}/workdir/undo`, { snapshot: "../../HEAD" })).status).toBe(400);
  });

  it("rejects undo in another worktree and restores the original worktree on retry", async () => {
    const root = mkdtempSync(join(tmpdir(), "arise-undo-"));
    const ctx = setup({}, undefined, {}, { repo: createGitRepo(root) });
    const a = join(root, basename(ctx.repo), "a");
    const b = join(root, basename(ctx.repo), "b");
    const baseline = "original\n";
    const draftA = "draft A\n";
    const draftB = Buffer.from("different draft B\r\n");
    try {
      sh(ctx.repo, ["init", "-q", "-b", "main"]);
      writeFileSync(join(ctx.repo, "a.txt"), baseline);
      sh(ctx.repo, ["add", "a.txt"]);
      sh(ctx.repo, ["commit", "-qm", "base"]);
      sh(ctx.repo, ["worktree", "add", "-q", "-b", "checkout-a", a]);
      sh(ctx.repo, ["worktree", "add", "-q", "-b", "checkout-b", b]);
      const id = ctx.engine.life.createQuest(ctx.rt.id, "work", "simple");
      ctx.engine.life.switchWorkdir(id, a, "checkout-a");
      const quest = `/api/quests/${id}`;
      const workdir = `${quest}/workdir`;
      writeFileSync(join(a, "a.txt"), draftA);
      const revert = await post(ctx, `${workdir}/revert`, { files: [{ path: "a.txt" }], to: "head" });
      expect(revert.status).toBe(200);
      const { snapshot } = await json<{ snapshot: string }>(revert);
      const listed = await json(await ctx.app.request(`${workdir}/snapshots`));

      expect((await post(ctx, `${quest}/worktree`, { target: b })).status).toBe(200);
      writeFileSync(join(b, "a.txt"), draftB);
      const undo = { snapshot, notify: true };
      const eventsBeforeUndo = ctx.engine.store.questEvents.list(id);
      const mismatch = await post(ctx, `${workdir}/undo`, undo);
      expect(mismatch.status).toBe(409);
      expect(await json(mismatch)).toEqual({ conflict: true, error: expect.stringMatching(/Switch back.*retry Undo/) });
      expect(readFileSync(join(a, "a.txt"), "utf8")).toBe(baseline);
      expect(readFileSync(join(b, "a.txt"))).toEqual(draftB);
      expect(await json(await ctx.app.request(`${workdir}/snapshots`))).toEqual(listed);
      expect(ctx.engine.store.questEvents.list(id)).toEqual(eventsBeforeUndo);

      expect((await post(ctx, `${quest}/worktree`, { target: a, confirm: true })).status).toBe(200);
      expect((await post(ctx, `${workdir}/undo`, undo)).status).toBe(200);
      expect(readFileSync(join(a, "a.txt"), "utf8")).toBe(draftA);
      expect(readFileSync(join(b, "a.txt"))).toEqual(draftB);
      expect(await json(await ctx.app.request(`${workdir}/snapshots`))).toEqual({ snapshots: [] });
      expect(ctx.engine.store.questEvents.list(id).filter((event) => event.kind === "workdir.undo")).toHaveLength(1);
    } finally {
      ctx.engine.close();
      rmSync(ctx.dir, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps legacy snapshots listed and directs the user to manual recovery", async () => {
    const ctx = setup();
    const { id, wd } = gitQuest(ctx);
    const snapshot = "01700000000000-12345678";
    const ref = `refs/arise/snapshots/${id}/${snapshot}`;
    const commit = sh(wd, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", '["a.txt"]']).trim();
    sh(wd, ["update-ref", ref, commit]);
    const workdir = `/api/quests/${id}/workdir`;
    const listing = { snapshots: [{ id: snapshot, at: 1_700_000_000_000, paths: ["a.txt"] }] };
    expect(await json(await ctx.app.request(`${workdir}/snapshots`))).toEqual(listing);
    const undo = await post(ctx, `${workdir}/undo`, { snapshot });
    expect(undo.status).toBe(409);
    expect(await json(undo)).toEqual({
      conflict: true,
      error: expect.stringContaining(`Recover its contents manually from Git ref ${ref}`),
    });
    expect(await json(await ctx.app.request(`${workdir}/snapshots`))).toEqual(listing);
    expect(sh(wd, ["rev-parse", ref]).trim()).toBe(commit);
    expect(readFileSync(join(wd, "a.txt"), "utf8")).toBe("one\nTWO\nthree\n");
  });

  it("restores single hunks and reports stale ids", async () => {
    const ctx = setup();
    const { id, wd } = gitQuest(ctx);
    const diff = await json<{ hunks: { id: string }[] }>(await ctx.app.request(`/api/quests/${id}/workdir/diff?path=a.txt&context=1`));
    const hunk = diff.hunks[0]?.id ?? "";
    const toHead = await post(ctx, `/api/quests/${id}/workdir/revert`, {
      files: [{ path: "a.txt" }],
      to: "head",
      hunks: [hunk],
      context: 1,
    });
    expect(toHead.status).toBe(400);
    const two = await post(ctx, `/api/quests/${id}/workdir/revert`, {
      files: [{ path: "a.txt" }, { path: "new.txt" }],
      to: "base",
      hunks: [hunk],
    });
    expect(two.status).toBe(400);
    const ok = await post(ctx, `/api/quests/${id}/workdir/revert`, { files: [{ path: "a.txt" }], to: "base", hunks: [hunk], context: 1 });
    expect(ok.status).toBe(200);
    expect(readFileSync(join(wd, "a.txt"), "utf8")).toBe("one\ntwo\nthree\n");
    const stale = await post(ctx, `/api/quests/${id}/workdir/revert`, {
      files: [{ path: "a.txt" }],
      to: "base",
      hunks: [hunk],
      context: 1,
    });
    expect(stale.status).toBe(409);
    expect(await json(stale)).toMatchObject({ stale: true, missing: [hunk] });
    const { snapshot } = await json<{ snapshot: string }>(ok);
    expect(await json(await ctx.app.request(`/api/quests/${id}/workdir/snapshots`))).toEqual({
      snapshots: [{ id: snapshot, at: expect.any(Number), paths: ["a.txt"] }],
    });
    sh(wd, ["switch", "-q", "-c", "other"]);
    expect((await post(ctx, `/api/quests/${id}/workdir/undo`, { snapshot })).status).toBe(409);
    sh(wd, ["switch", "-q", "quest"]);
    expect((await post(ctx, `/api/quests/${id}/workdir/undo`, { snapshot })).status).toBe(200);
    expect(readFileSync(join(wd, "a.txt"), "utf8")).toBe("one\nTWO\nthree\n");
  });

  it("notifies the agent when asked", async () => {
    const ctx = setup();
    const { id } = gitQuest(ctx);
    const r = await post(ctx, `/api/quests/${id}/workdir/revert`, { files: [{ path: "a.txt" }], to: "head", notify: true });
    expect(r.status).toBe(200);
    const kinds = ctx.engine.store.questEvents.list(id).map((e) => e.kind);
    expect(kinds).toContain("workdir.restored");
  });

  it("compares saved step ranges without leaking subsequent edits", async () => {
    const ctx = setup();
    const { id, wd } = gitQuest(ctx);
    const before = sh(wd, ["rev-parse", "main"]).trim();
    const after = sh(wd, ["rev-parse", "HEAD"]).trim();
    ctx.engine.life.event(id, "workspace.range", JSON.stringify({ stepId: "build", before, after }));
    const ranges = await json<{ ranges: { id: string }[] }>(await ctx.app.request(`/api/quests/${id}/workdir/ranges`));
    const range = ranges.ranges[0]?.id;
    expect(range).toBeString();
    const view = await json<{ readOnly: boolean; files: { path: string }[] }>(
      await ctx.app.request(`/api/quests/${id}/workdir/changes?range=${range}`),
    );
    expect(view.readOnly).toBe(true);
    expect(view.files.map((file) => file.path)).toEqual(["saved.txt"]);
    const diff = await json(await ctx.app.request(`/api/quests/${id}/workdir/diff?path=saved.txt&range=${range}`));
    expect(JSON.stringify(diff)).toContain("saved");
    const content = await json(await ctx.app.request(`/api/quests/${id}/workdir/file?path=a.txt&range=${range}`));
    expect(content).toMatchObject({ text: "one\ntwo\nthree\n" });
    expect((await ctx.app.request(`/api/quests/${id}/workdir/changes?range=missing`)).status).toBe(404);
    ctx.engine.life.event(id, "workspace.range", JSON.stringify({ stepId: "gone", before: "a".repeat(40), after }));
    const latest = await json<{ ranges: { id: string }[] }>(await ctx.app.request(`/api/quests/${id}/workdir/ranges`));
    expect((await ctx.app.request(`/api/quests/${id}/workdir/changes?range=${latest.ranges.at(-1)?.id}`)).status).toBe(410);
  });

  it("reads a retained branch after workdir removal without reading another checkout's edits", async () => {
    const ctx = setup();
    const { id, wd } = gitQuest(ctx);
    sh(ctx.repo, ["clone", "-q", wd, "."]);
    ctx.engine.store.quests.patch(id, { repo_id: ctx.rt.id, ref: "quest" });
    rmSync(wd, { recursive: true });
    writeFileSync(join(ctx.repo, "saved.txt"), "unrelated\n");
    const view = await json(await ctx.app.request(`/api/quests/${id}/workdir/changes`));
    expect(view).toMatchObject({ available: true, vcs: true, readOnly: true });
    const content = await json(await ctx.app.request(`/api/quests/${id}/workdir/file?path=saved.txt`));
    expect(content).toMatchObject({ text: "saved\n" });
    expect((await post(ctx, `/api/quests/${id}/workdir/editor`, { path: "saved.txt" })).status).toBe(404);
    expect((await post(ctx, `/api/quests/${id}/workdir/revert`, { files: [{ path: "saved.txt" }], to: "head" })).status).toBe(404);
  });

  it("exports applicable patches and validates editor links without executing commands", async () => {
    const ctx = setup();
    const { id, wd } = gitQuest(ctx);
    const patch = await json<{ text: string }>(await ctx.app.request(`/api/quests/${id}/workdir/patch?path=new.txt`));
    expect(patch.text).toContain("+new\n");
    expect(patch.text.endsWith("\n")).toBe(true);
    const editor = await post(ctx, `/api/quests/${id}/workdir/editor`, { path: "a.txt" });
    expect(await json(editor)).toEqual({ uri: `vscode://file${wd}/a.txt` });
    expect((await post(ctx, `/api/quests/${id}/workdir/editor`, { path: "../outside" })).status).toBe(400);
    expect((await post(ctx, `/api/quests/${id}/workdir/editor`, { path: "missing" })).status).toBe(404);
    expect((await ctx.app.request(`/api/quests/${id}/workdir/watch?dirs=../outside`)).status).toBe(400);
    expect(
      (await ctx.app.request(`/api/quests/${id}/workdir/watch?dirs=${encodeURIComponent(Array.from({ length: 65 }, () => "").join("\n"))}`))
        .status,
    ).toBe(400);
    writeFileSync(join(wd, "large.txt"), "a".repeat(1_000_001));
    expect((await ctx.app.request(`/api/quests/${id}/workdir/patch?path=large.txt`)).status).toBe(413);
  });
});
