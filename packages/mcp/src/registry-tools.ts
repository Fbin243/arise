import { ApiError, unwrap } from "@arise/client";
import { z } from "zod";
import { id, normalizeScope, object, queryRepo, queryScope, register, repoShape, scopeShape, type ToolContext } from "./tools.js";

export const REGISTRY_KINDS = ["agents", "skills", "tools", "mcps", "pipelines", "cron", "webhooks", "channels", "triggers"] as const;
const kindShape = { kind: z.enum(REGISTRY_KINDS) };
const entryShape = { ...kindShape, id, ...repoShape };

export function entryBody(a: { raw?: string | undefined; value?: z.infer<typeof object> | undefined; system?: string | undefined }) {
  if ((a.raw === undefined) === (a.value === undefined)) throw new ApiError("Provide exactly one of raw or value", 400);
  const system = a.system === undefined ? {} : { system: a.system };
  if (a.raw !== undefined) return { ...system, raw: a.raw };
  if (a.value !== undefined) return { ...system, value: a.value };
  throw new ApiError("Provide exactly one of raw or value", 400);
}

type EntryInput = Parameters<typeof entryBody>[0] & Parameters<typeof queryScope>[0];

export function normalizeEntry<T extends EntryInput>(input: T): Promise<T> {
  queryScope(input);
  entryBody(input);
  return Promise.resolve(input);
}

export function registerRegistryTools(ctx: ToolContext): void {
  const c = ctx.api.api;
  register(ctx, {
    name: "arise_registry_list",
    operation: "registry_agents_list",
    shape: { ...kindShape, ...repoShape, view: z.enum(["registry", "operational"]).optional() },
    run: (a) => {
      if (a.kind === "cron" || a.kind === "webhooks") {
        if (a.view === "operational" || a.view === undefined) {
          if (a.repo !== undefined) throw new ApiError("Operational lists do not support repo; select registry view", 400);
          return a.kind === "cron" ? unwrap(c.cron.$get()) : unwrap(c.webhooks.$get());
        }
        return unwrap(c.registry.entries[a.kind].$get({ query: queryRepo(a) }));
      }
      return unwrap(c[a.kind].$get({ query: queryRepo(a) }));
    },
  });
  register(ctx, {
    name: "arise_registry_get",
    operation: "registry_agents_get",
    shape: entryShape,
    run: (a) => unwrap(c[a.kind][":id"].$get({ param: { id: a.id }, query: queryRepo(a) })),
  });
  register(ctx, {
    name: "arise_registry_save",
    operation: "registry_agents_save",
    identity: (a) => `registry_${a.kind}_save`,
    shape: { ...entryShape, ...scopeShape, raw: z.string().optional(), value: object.optional(), system: z.string().optional() },
    normalize: (a) => {
      if (a.system !== undefined && a.kind !== "agents") throw new ApiError("system is only valid for agents", 400);
      return normalizeEntry(a);
    },
    run: (a) => unwrap(c[a.kind][":id"].$put({ param: { id: a.id }, query: queryScope(a), json: entryBody(a) })),
  });
  register(ctx, {
    name: "arise_registry_set_enabled",
    operation: "registry_agents_set_enabled",
    identity: (a) => `registry_${a.kind}_set_enabled`,
    shape: { ...entryShape, ...scopeShape, enabled: z.boolean() },
    normalize: normalizeScope,
    run: (a) => unwrap(c[a.kind][":id"].$patch({ param: { id: a.id }, query: queryScope(a), json: { enabled: a.enabled } })),
  });
  register(ctx, {
    name: "arise_registry_delete",
    operation: "registry_agents_delete",
    identity: (a) => `registry_${a.kind}_delete`,
    shape: { ...entryShape, ...scopeShape },
    normalize: normalizeScope,
    run: (a) => unwrap(c[a.kind][":id"].$delete({ param: { id: a.id }, query: queryScope(a) })),
  });
  register(ctx, {
    name: "arise_registry_test",
    operation: "registry_agents_test",
    risk: "X",
    shape: { ...entryShape, input: object.optional() },
    identity: (a) => (a.kind === "webhooks" ? "webhook_test" : `registry_${a.kind}_test`),
    normalize: (a) => {
      if (a.kind === "webhooks" && a.repo !== undefined)
        throw new ApiError("Webhook delivery test does not support repo; use webhook_validate for scoped validation", 400);
      return Promise.resolve(a);
    },
    run: (a) => {
      if (a.kind === "webhooks") {
        return unwrap(c.webhooks[":id"].test.$post({ param: { id: a.id }, json: a.input ?? {} }));
      }
      return unwrap(c[a.kind][":id"].test.$post({ param: { id: a.id }, query: queryRepo(a), json: a.input ?? {} }));
    },
  });
  register(ctx, {
    name: "arise_pipeline_run",
    operation: "pipeline_run",
    shape: { id, repo: id, prompt: id, facts: object.optional() },
    run: ({ id: pipeline, ...json }) => unwrap(c.pipelines[":id"].run.$post({ param: { id: pipeline }, json })),
  });
  registerConfigTools(ctx);
}

function registerConfigTools(ctx: ToolContext): void {
  const c = ctx.api.api.registry;
  const shape = { ...repoShape, scope: z.enum(["user", "project"]).optional(), path: id.optional() };
  register(ctx, {
    name: "arise_registry_init",
    operation: "registry_init",
    shape: { ...shape, model: id.optional() },
    run: (a) => unwrap(c.init.$post({ json: a })),
  });
  register(ctx, {
    name: "arise_registry_validate",
    operation: "registry_validate",
    shape,
    run: (a) => unwrap(c.validate.$post({ json: a })),
  });
  register(ctx, { name: "arise_schema_list", operation: "schema_list", shape: {}, run: () => unwrap(c.schemas.$get()) });
  register(ctx, {
    name: "arise_schema_get",
    operation: "schema_get",
    shape: { concept: id },
    run: (a) => unwrap(c.schemas[":concept"].$get({ param: a })),
  });
}
