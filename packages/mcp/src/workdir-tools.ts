import { unwrap } from "@arise/client";
import { z } from "zod";
import { id, register, type ToolContext } from "./tools.js";

const relPath = z.string().max(4096);
const file = z.object({ path: id, from: id.nullable().optional() });

export function registerWorkdirTools(ctx: ToolContext): void {
  const c = ctx.api.api.quests[":id"].workdir;
  register(ctx, {
    name: "arise_workdir_changes",
    operation: "workdir_changes",
    shape: { id, range: id.optional() },
    run: ({ id: quest, range }) => unwrap(c.changes.$get({ param: { id: quest }, query: { range } })),
  });
  register(ctx, {
    name: "arise_workdir_tree",
    operation: "workdir_tree",
    shape: { id, path: relPath.optional() },
    run: ({ id: quest, path }) => unwrap(c.tree.$get({ param: { id: quest }, query: { path: path ?? "" } })),
  });
  register(ctx, {
    name: "arise_workdir_diff",
    operation: "workdir_diff",
    shape: {
      id,
      path: id,
      from: id.optional(),
      context: z.number().int().min(0).max(50).optional(),
      ignoreWhitespace: z.boolean().optional(),
      range: id.optional(),
    },
    run: ({ id: quest, path, from, context, ignoreWhitespace, range }) =>
      unwrap(
        c.diff.$get({
          param: { id: quest },
          query: {
            path,
            ...(from === undefined ? {} : { from }),
            ...(context === undefined ? {} : { context: String(context) }),
            ws: ignoreWhitespace === true ? "1" : "0",
            range,
          },
        }),
      ),
  });
  register(ctx, {
    name: "arise_workdir_file",
    operation: "workdir_file",
    shape: { id, path: id, rev: z.enum(["work", "head", "base"]).optional(), range: id.optional() },
    run: ({ id: quest, path, rev, range }) => unwrap(c.file.$get({ param: { id: quest }, query: { path, rev: rev ?? "work", range } })),
  });
  register(ctx, {
    name: "arise_workdir_ranges",
    operation: "workdir_ranges",
    shape: { id },
    run: (param) => unwrap(c.ranges.$get({ param })),
  });
  register(ctx, {
    name: "arise_workdir_patch",
    operation: "workdir_patch",
    shape: { id, path: id.optional(), range: id.optional() },
    run: ({ id: quest, ...query }) => unwrap(c.patch.$get({ param: { id: quest }, query })),
  });
  register(ctx, {
    name: "arise_workdir_editor",
    operation: "workdir_editor",
    shape: { id, path: id },
    run: ({ id: quest, path }) => unwrap(c.editor.$post({ param: { id: quest }, json: { path } })),
  });
  register(ctx, {
    name: "arise_workdir_snapshots",
    operation: "workdir_snapshots",
    shape: { id },
    run: (a) => unwrap(c.snapshots.$get({ param: a })),
  });
  register(ctx, {
    name: "arise_workdir_revert",
    operation: "workdir_revert",
    shape: {
      id,
      files: z.array(file).min(1).max(500),
      to: z.enum(["head", "base"]),
      hunks: z.array(id).max(500).optional(),
      context: z.number().int().min(0).max(50).optional(),
      notify: z.boolean().optional(),
      confirm: z.boolean().optional(),
    },
    run: ({ id: quest, ...json }) => unwrap(c.revert.$post({ param: { id: quest }, json })),
  });
  register(ctx, {
    name: "arise_workdir_undo",
    operation: "workdir_undo",
    shape: { id, snapshot: id, notify: z.boolean().optional() },
    run: ({ id: quest, ...json }) => unwrap(c.undo.$post({ param: { id: quest }, json })),
  });
}
