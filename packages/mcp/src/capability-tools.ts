import {
  ApiError,
  agentSurface,
  surfaceDeferredCapabilities,
  surfaceLocalExceptions,
  surfaceTransportExceptions,
  unwrap,
  upgradeCapability,
} from "@arise/client";
import type { ToolContext } from "./tools.js";
import { register, toolFailure } from "./tools.js";
import { privateOperation } from "./private-input.js";
import { z } from "zod";

export function registerCapabilityTools(ctx: ToolContext): void {
  ctx.server.registerTool(
    "arise_capabilities",
    {
      description: "Read the version-matched operation catalog, tool mappings and explicit limitations",
      inputSchema: z.strictObject({}),
      outputSchema: z.object({ data: z.json() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      let upgrade: Awaited<ReturnType<typeof upgradeCapability>>;
      try {
        upgrade = await upgradeCapability(ctx.api);
      } catch (error) {
        return toolFailure(error);
      }
      const data = {
        operations: Object.entries(agentSurface).map(([operation, descriptor]) => ({
          operation,
          ...descriptor,
          tool: `arise_${operation.replace(/^registry_(agents|skills|tools|mcps|pipelines|cron|webhooks|channels|triggers)_/, "registry_")}`,
        })),
        deferred: surfaceDeferredCapabilities,
        upgrade,
        local: surfaceLocalExceptions,
        transport: surfaceTransportExceptions,
        authority: "API credentials grant full authority; MCP policy is not OS isolation",
        approval: "Sensitive operations fail closed without a trusted approval callback",
        privateInput: "Secrets require opaque one-use references from a trusted private input callback",
      };
      return { structuredContent: { data }, content: [{ type: "text" as const, text: JSON.stringify({ data }) }] };
    },
  );
  register(ctx, {
    name: "arise_dashboard_login",
    operation: "dashboard_login",
    shape: {},
    run: () =>
      privateOperation(async () => {
        const deliver = ctx.options.deliverPrivate;
        if (deliver === undefined) throw new ApiError("Private output unavailable; run arise dashboard in your local terminal", 403);
        const login = await unwrap(ctx.api.api.dashboard.login.$post());
        await deliver({ operation: "dashboard_login", target: ctx.options.target ?? "configured daemon", value: login });
        return {
          actionNeeded: true,
          sensitive: true,
          expiresInSec: 120,
          message: "Open the login link delivered through your private client",
        };
      }),
  });
}
