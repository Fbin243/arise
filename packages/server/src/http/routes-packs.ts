import { Hono } from "hono";
import { z } from "zod";
import type { QuestService } from "../app/quest-service.js";
import { HttpError, repoOf, targetOf } from "../app/registry-store.js";
import { type PackToolsInput, publishPack, runPackTests, validatePackPath } from "../packs/tools.js";
import { statesOf } from "../packs/integration-check.js";
import type { ServeApi } from "../packs/scenario-run.js";
import { searchPacks } from "../packs/search.js";
import {
  applyInspection,
  describeFailure,
  findPack,
  listPacks,
  otherScopes,
  removeInstalledPack,
  scopeOf,
  writePackSettings,
} from "../packs/service.js";
import { inspectionView } from "../packs/views.js";
import { optionalText, requiredText, scopeQuery, valid } from "./validate.js";

export interface PackRouteDeps {
  engine: QuestService;
  scenarioApi: ServeApi;
  onChange?: (() => void) | undefined;
}

const repoQuery = z.object({ repo: z.string().optional() });
const inspectBody = z.object({ source: requiredText("source"), scope: optionalText, repo: optionalText });
const updateBody = z.object({ id: requiredText("id"), scope: optionalText, repo: optionalText });
const scopeBody = z.object({ scope: optionalText, repo: optionalText });
const installBody = z.object({ token: requiredText("token"), confirm: requiredText("confirm") });
const cancelBody = z.object({ token: requiredText("token") });
const nameParam = z.object({ owner: z.string(), name: z.string() });
const settingsBody = z.object({ enabled: z.boolean().optional(), config: z.record(z.string(), z.unknown()).optional() });
const removeQuery = z.object({ scope: z.string().optional(), repo: z.string().optional(), force: z.enum(["true", "false"]).optional() });
const searchQuery = z.object({ q: z.string().optional(), index: z.string().optional(), github: z.enum(["true", "false"]).optional() });
const pathBody = z.object({ path: requiredText("path"), tag: optionalText, dryRun: z.boolean().optional() });

async function guarded<Value>(work: () => Promise<Value> | Value): Promise<Value> {
  try {
    return await work();
  } catch (error) {
    throw describeFailure(error);
  }
}

export function packRoutes(d: PackRouteDeps) {
  const { engine } = d;
  const changed = () => d.onChange?.();
  const toolsInput = (body: z.infer<typeof pathBody>): PackToolsInput => ({
    path: body.path,
    ...(body.tag === undefined ? {} : { tag: body.tag }),
    ...(body.dryRun === undefined ? {} : { dryRun: body.dryRun }),
  });
  return new Hono()
    .get("/packs", valid("query", repoQuery), (c) => c.json(listPacks(engine, repoOf(engine, c.req.valid("query").repo))))
    .get("/packs/outdated", valid("query", scopeQuery), async (c) => {
      const q = c.req.valid("query");
      const target = targetOf(engine, q.scope, q.repo);
      return c.json({ items: await guarded(() => engine.packs.outdated(scopeOf(target))) });
    })
    .get("/packs/verify", valid("query", scopeQuery), (c) => {
      const q = c.req.valid("query");
      const target = targetOf(engine, q.scope, q.repo);
      const set = target.repo === undefined ? engine.config.baseSet : target.repo.set;
      return c.json({ results: engine.packs.verify(scopeOf(target), statesOf(set.list)) });
    })
    .get("/packs/search", valid("query", searchQuery), async (c) => {
      const q = c.req.valid("query");
      const extra = (q.index ?? "").split(",").filter((entry) => entry !== "");
      const found = await searchPacks(q.q ?? "", {
        fetch: engine.packFetch,
        githubApi: engine.packOptions.githubApi ?? "https://api.github.com",
        indexes: [...(engine.packOptions.indexes ?? []), ...extra],
        github: q.github !== "false",
      });
      return c.json(found);
    })
    .post("/packs/inspect", valid("json", inspectBody), async (c) => {
      const body = c.req.valid("json");
      const target = targetOf(engine, body.scope, body.repo);
      return c.json(
        inspectionView(await guarded(() => engine.packs.inspectAdd(scopeOf(target), body.source, otherScopes(engine, target)))),
      );
    })
    .post("/packs/update", valid("json", updateBody), async (c) => {
      const body = c.req.valid("json");
      const target = targetOf(engine, body.scope, body.repo);
      return c.json(inspectionView(await guarded(() => engine.packs.inspectUpdate(scopeOf(target), body.id, otherScopes(engine, target)))));
    })
    .post("/packs/restore", valid("json", scopeBody), async (c) => {
      const body = c.req.valid("json");
      const target = targetOf(engine, body.scope, body.repo);
      const inspection = await guarded(() => engine.packs.inspectRestore(scopeOf(target)));
      return c.json(inspection === undefined ? { upToDate: true as const } : inspectionView(inspection));
    })
    .post("/packs/install", valid("json", installBody), (c) => {
      const body = c.req.valid("json");
      const result = applyInspection(engine, engine.packs.get(body.token), body.confirm);
      changed();
      return c.json({ ok: true, ...result });
    })
    .post("/packs/cancel", valid("json", cancelBody), (c) => {
      engine.packs.cancel(c.req.valid("json").token);
      return c.json({ ok: true });
    })
    .post("/packs/validate", valid("json", pathBody), async (c) =>
      c.json(await guarded(() => validatePackPath(engine, toolsInput(c.req.valid("json"))))),
    )
    .post("/packs/test", valid("json", pathBody), async (c) =>
      c.json(await guarded(() => runPackTests(engine, toolsInput(c.req.valid("json")), d.scenarioApi))),
    )
    .post("/packs/publish", valid("json", pathBody), async (c) =>
      c.json(await guarded(() => publishPack(engine, toolsInput(c.req.valid("json"))))),
    )
    .get("/packs/:owner/:name", valid("param", nameParam), valid("query", repoQuery), (c) => {
      const { owner, name } = c.req.valid("param");
      return c.json(findPack(engine, repoOf(engine, c.req.valid("query").repo), `${owner}/${name}`));
    })
    .put("/packs/:owner/:name/settings", valid("param", nameParam), valid("query", scopeQuery), valid("json", settingsBody), (c) => {
      const { owner, name } = c.req.valid("param");
      const q = c.req.valid("query");
      const result = writePackSettings(engine, targetOf(engine, q.scope, q.repo), `${owner}/${name}`, c.req.valid("json"));
      changed();
      return c.json({ ok: true, ...result });
    })
    .delete("/packs/:owner/:name", valid("param", nameParam), valid("query", removeQuery), (c) => {
      const { owner, name } = c.req.valid("param");
      const q = c.req.valid("query");
      const target = targetOf(engine, q.scope, q.repo);
      try {
        const removed = removeInstalledPack(engine, target, `${owner}/${name}`, q.force === "true");
        const reloadProblems = engine.reloadAll();
        changed();
        return c.json({ ok: true, removed, reloadProblems });
      } catch (error) {
        throw error instanceof HttpError ? error : describeFailure(error);
      }
    });
}
