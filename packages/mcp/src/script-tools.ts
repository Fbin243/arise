import { unwrap } from "@arise/client";
import { z } from "zod";
import { consumePrivate, privateOperation, secretReference } from "./private-input.js";
import { id, object, register, repoShape, type ToolContext } from "./tools.js";

export function registerScriptTools(ctx: ToolContext): void {
  register(ctx, {
    name: "arise_script_test",
    operation: "script_test",
    shape: {
      run: id,
      kind: z.enum(["step", "cron", "webhook", "notify", "watch", "guardrail", "route"]),
      ...repoShape,
      args: z.array(z.string()).max(200).optional(),
      env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), secretReference).optional(),
      timeoutSec: z.number().positive().max(300).optional(),
      input: object.optional(),
    },
    run: ({ env, ...body }) => {
      if (env === undefined || Object.keys(env).length === 0) return unwrap(ctx.api.api.scripts.test.$post({ json: body }));
      return privateOperation(async () => {
        const values: Record<string, string> = {};
        for (const [key, reference] of Object.entries(env)) values[key] = await consumePrivate(ctx, reference);
        const result = await unwrap(ctx.api.api.scripts.test.$post({ json: { ...body, env: values } }));
        return { ok: result.ok, result: { kind: result.result.kind }, sensitive: true, message: "Private execution output withheld" };
      });
    },
  });
}
