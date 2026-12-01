import { unwrap } from "@arise/client";
import { z } from "zod";
import { entryBody, normalizeEntry } from "./registry-tools.js";
import { object, queryScope, register, scopeShape, type ToolContext } from "./tools.js";

const basename = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
  .refine((value) => !value.includes(".."));
const definitionShape = { ...scopeShape, kind: z.enum(["actions", "events", "watchers"]) };
const listShape = { limit: z.number().int().min(1).max(200).optional() };

export function registerAuthoringTools(ctx: ToolContext): void {
  const c = ctx.api.api.definitions;
  const shape = { ...definitionShape, id: basename };
  register(ctx, {
    name: "arise_definition_list",
    operation: "definition_list",
    shape: { ...definitionShape, ...listShape },
    run: (a) =>
      unwrap(
        c[":kind"].$get({
          param: { kind: a.kind },
          query: { ...queryScope(a), ...(a.limit === undefined ? {} : { limit: String(a.limit) }) },
        }),
      ),
  });
  register(ctx, {
    name: "arise_definition_get",
    operation: "definition_get",
    shape,
    run: (a) => unwrap(c[":kind"][":id"].$get({ param: { kind: a.kind, id: a.id }, query: queryScope(a) })),
  });
  register(ctx, {
    name: "arise_definition_save",
    operation: "definition_save",
    shape: { ...shape, raw: z.string().optional(), value: object.optional() },
    normalize: normalizeEntry,
    run: (a) => unwrap(c[":kind"][":id"].$put({ param: { kind: a.kind, id: a.id }, query: queryScope(a), json: entryBody(a) })),
  });
  register(ctx, {
    name: "arise_definition_delete",
    operation: "definition_delete",
    shape,
    run: (a) => unwrap(c[":kind"][":id"].$delete({ param: { kind: a.kind, id: a.id }, query: queryScope(a) })),
  });
  registerScriptTools(ctx);
}

function registerScriptTools(ctx: ToolContext): void {
  const c = ctx.api.api["script-files"];
  const shape = { ...scopeShape, id: basename };
  register(ctx, {
    name: "arise_script_file_list",
    operation: "script_file_list",
    shape: { ...scopeShape, ...listShape },
    run: (a) => unwrap(c.$get({ query: { ...queryScope(a), ...(a.limit === undefined ? {} : { limit: String(a.limit) }) } })),
  });
  register(ctx, {
    name: "arise_script_file_get",
    operation: "script_file_get",
    shape,
    run: (a) => unwrap(c[":id"].$get({ param: { id: a.id }, query: queryScope(a) })),
  });
  register(ctx, {
    name: "arise_script_file_save",
    operation: "script_file_save",
    shape: { ...shape, content: z.string(), executable: z.boolean() },
    run: (a) =>
      unwrap(c[":id"].$put({ param: { id: a.id }, query: queryScope(a), json: { content: a.content, executable: a.executable } })),
  });
  register(ctx, {
    name: "arise_script_file_delete",
    operation: "script_file_delete",
    shape,
    run: (a) => unwrap(c[":id"].$delete({ param: { id: a.id }, query: queryScope(a) })),
  });
}
