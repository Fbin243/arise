import { ApiError, unwrap } from "@arise/client";
import { z } from "zod";
import { id, normalizeScope, object, queryRepo, queryScope, register, repoShape, scopeShape, type ToolContext } from "./tools.js";

const packId = id.refine(
  (value) => value.split("/").length === 2 && value.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
);

function flag(value: boolean) {
  return value ? ("true" as const) : ("false" as const);
}

function packParam(value: string) {
  const [owner, name] = value.split("/");
  if (owner === undefined || name === undefined) throw new ApiError("Pack id must be owner/name", 400);
  return { owner, name };
}

export function registerPackTools(ctx: ToolContext): void {
  const c = ctx.api.api.packs;
  register(ctx, { name: "arise_pack_list", operation: "pack_list", shape: repoShape, run: (a) => unwrap(c.$get({ query: queryRepo(a) })) });
  register(ctx, {
    name: "arise_pack_get",
    operation: "pack_get",
    shape: { id: packId, ...repoShape },
    run: (a) => unwrap(c[":owner"][":name"].$get({ param: packParam(a.id), query: queryRepo(a) })),
  });
  for (const kind of ["outdated", "verify"] as const) {
    register(ctx, {
      name: `arise_pack_${kind}`,
      operation: `pack_${kind}`,
      shape: scopeShape,
      normalize: normalizeScope,
      run: (a) =>
        kind === "outdated" ? unwrap(c.outdated.$get({ query: queryScope(a) })) : unwrap(c.verify.$get({ query: queryScope(a) })),
    });
  }
  register(ctx, {
    name: "arise_pack_search",
    operation: "pack_search",
    shape: { q: z.string().optional(), indexes: z.array(id).optional(), github: z.boolean().optional() },
    run: (a) =>
      unwrap(
        c.search.$get({
          query: {
            ...(a.q === undefined ? {} : { q: a.q }),
            ...(a.indexes === undefined ? {} : { index: a.indexes.join(",") }),
            ...(a.github === undefined ? {} : { github: flag(a.github) }),
          },
        }),
      ),
  });
  registerPackReviews(ctx);
  registerPackWrites(ctx);
}

function registerPackReviews(ctx: ToolContext): void {
  const c = ctx.api.api.packs;
  register(ctx, {
    name: "arise_pack_inspect",
    operation: "pack_inspect",
    shape: { ...scopeShape, source: id },
    normalize: normalizeScope,
    run: (a) => unwrap(c.inspect.$post({ json: { ...queryScope(a), source: a.source } })),
  });
  register(ctx, {
    name: "arise_pack_update_review",
    operation: "pack_update_review",
    shape: { ...scopeShape, id: packId },
    normalize: normalizeScope,
    run: (a) => unwrap(c.update.$post({ json: { ...queryScope(a), id: a.id } })),
  });
  register(ctx, {
    name: "arise_pack_restore_review",
    operation: "pack_restore_review",
    shape: scopeShape,
    normalize: normalizeScope,
    run: (a) => unwrap(c.restore.$post({ json: queryScope(a) })),
  });
  register(ctx, {
    name: "arise_pack_install",
    operation: "pack_install",
    shape: { token: id, confirm: id },
    run: (a) => unwrap(c.install.$post({ json: a })),
  });
  register(ctx, {
    name: "arise_pack_cancel",
    operation: "pack_cancel",
    shape: { token: id },
    run: (a) => unwrap(c.cancel.$post({ json: a })),
  });
}

function registerPackWrites(ctx: ToolContext): void {
  const c = ctx.api.api.packs;
  register(ctx, {
    name: "arise_pack_settings_set",
    operation: "pack_settings_set",
    shape: { ...scopeShape, id: packId, enabled: z.boolean().optional(), config: object.optional() },
    normalize: normalizeScope,
    run: (a) =>
      unwrap(
        c[":owner"][":name"].settings.$put({
          param: packParam(a.id),
          query: queryScope(a),
          json: {
            ...(a.enabled === undefined ? {} : { enabled: a.enabled }),
            ...(a.config === undefined ? {} : { config: a.config }),
          },
        }),
      ),
  });
  register(ctx, {
    name: "arise_pack_remove",
    operation: "pack_remove",
    shape: { ...scopeShape, id: packId, force: z.boolean().optional() },
    normalize: normalizeScope,
    run: (a) =>
      unwrap(
        c[":owner"][":name"].$delete({
          param: packParam(a.id),
          query: {
            ...queryScope(a),
            ...(a.force === undefined ? {} : { force: flag(a.force) }),
          },
        }),
      ),
  });
  for (const kind of ["validate", "test", "publish"] as const) {
    register(ctx, {
      name: `arise_pack_${kind}`,
      operation: `pack_${kind}`,
      shape: { path: id, tag: id.optional(), dryRun: z.boolean().optional() },
      run: (a) => {
        if (kind === "validate") return unwrap(c.validate.$post({ json: a }));
        if (kind === "test") return unwrap(c.test.$post({ json: a }));
        return unwrap(c.publish.$post({ json: a }));
      },
    });
  }
}
