import { z } from "zod/v4";
import { expr, scriptPath, templated } from "./common.js";
import { MatchSchema } from "./then.js";

const condition = {
  id: z.string().min(1).optional(),
  match: MatchSchema.optional(),
  if: expr().optional(),
  filter: scriptPath().optional(),
};

export const RouteSchema = z
  .union([
    z.strictObject({ ...condition, pipeline: z.string().min(1), with: templated().prefault({}) }),
    z.strictObject({ ...condition, route: scriptPath() }),
    z.strictObject({ else: z.enum(["reject", "reply"]), deliver: z.array(z.string().min(1)).default([]) }),
  ])
  .superRefine((value, ctx) => {
    if ("else" in value) {
      if (value.else === "reply" && value.deliver.length === 0)
        ctx.addIssue({ code: "custom", message: "else: reply needs deliver targets", path: ["deliver"] });
      return;
    }
    if (value.match !== undefined && value.if !== undefined)
      ctx.addIssue({ code: "custom", message: "use either match or if, not both", path: ["if"] });
  });

export const RoutesSchema = z.array(RouteSchema).superRefine((routes, ctx) => {
  const ids = new Set<string>();
  routes.forEach((route, index) => {
    if ("else" in route) {
      if (index !== routes.length - 1) ctx.addIssue({ code: "custom", message: "else must be last", path: [index] });
      return;
    }
    if (route.id === undefined) return;
    if (ids.has(route.id)) ctx.addIssue({ code: "custom", message: "duplicate route id", path: [index, "id"] });
    ids.add(route.id);
  });
});

export type Route = z.output<typeof RouteSchema>;
