import { join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { DEFAULT_TIMEOUT_SEC, runScript } from "@arise/core";
import { SCRIPT_KINDS, SCRIPT_PROTOCOLS } from "@arise/sdk/protocol";
import { channelTargets } from "../app/channels.js";
import type { QuestService } from "../app/quest-service.js";
import { record, requiredText, valid } from "./validate.js";

const testBody = z.object({
  run: requiredText("run"),
  kind: z.enum(SCRIPT_KINDS, { error: () => `kind must be one of ${SCRIPT_KINDS.join(", ")}` }),
  protocol: z.literal([...SCRIPT_PROTOCOLS]).optional(),
  repo: z.string().optional(),
  args: z.array(z.unknown()).optional(),
  env: record.optional(),
  timeoutSec: z.number().optional(),
  input: record.optional(),
});

function stringMap(v: Record<string, unknown> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(v ?? {}).map(([k, x]) => [k, typeof x === "string" ? x : JSON.stringify(x)]));
}

export function scriptRoutes(engine: QuestService) {
  return new Hono()
    .post("/scripts/test", valid("json", testBody), async (c) => {
      const body = c.req.valid("json");
      const repo = body.repo === undefined || body.repo === "" ? undefined : engine.config.repoByRef(body.repo);
      const dirs = [
        ...(repo === undefined ? [] : [join(repo.path, ".arise", "scripts")]),
        ...(engine.home === null ? [] : [join(engine.home, "scripts")]),
      ];
      const out = await runScript(
        engine.ports.script,
        {
          run: body.run,
          args: (body.args ?? []).map(String),
          env: stringMap(body.env),
          timeoutSec: body.timeoutSec ?? DEFAULT_TIMEOUT_SEC,
        },
        {
          kind: body.kind,
          ...(body.protocol === undefined ? {} : { protocol: body.protocol }),
          dirs,
          cwd: repo?.path ?? engine.home ?? process.cwd(),
          home: engine.home,
          key: (name) => engine.env(name),
        },
        body.input ?? {},
      );
      return c.json({ ok: out.kind !== "failed", result: out });
    })
    .get("/channel-targets", (c) => c.json({ items: channelTargets(engine) }))
    .get("/channel-results", (c) => c.json(Object.fromEntries(engine.automation.notifierResults)));
}
