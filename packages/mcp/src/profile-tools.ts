import { unwrap } from "@arise/client";
import { z } from "zod";
import { id, register, type ToolContext } from "./tools.js";
import { providerStatus } from "./provider-tools.js";
import { privateOperation } from "./private-input.js";

export function registerProfileTools(ctx: ToolContext): void {
  const c = ctx.api.api;
  register(ctx, {
    name: "arise_provider_profile_list",
    operation: "provider_profile_list",
    shape: {},
    run: () => unwrap(c["provider-profiles"].$get()),
  });
  register(ctx, {
    name: "arise_provider_profile_settings_get",
    operation: "provider_profile_settings_get",
    shape: {},
    run: () => unwrap(c["provider-profiles"].settings.$get()),
  });
  register(ctx, {
    name: "arise_provider_profile_settings_set",
    operation: "provider_profile_settings_set",
    shape: { autoSwitch: z.boolean() },
    run: (a) => unwrap(c["provider-profiles"].settings.$put({ json: a })),
  });
  register(ctx, {
    name: "arise_provider_profile_activate",
    operation: "provider_profile_activate",
    shape: { provider: id, profile: id },
    run: (a) => unwrap(c.providers[":id"].profiles[":profile"].activate.$post({ param: { id: a.provider, profile: a.profile } })),
  });
  register(ctx, {
    name: "arise_provider_profile_rename",
    operation: "provider_profile_rename",
    shape: { provider: id, profile: id, label: z.string().trim().min(1).max(120) },
    run: (a) =>
      unwrap(c.providers[":id"].profiles[":profile"].$patch({ param: { id: a.provider, profile: a.profile }, json: { label: a.label } })),
  });
  register(ctx, {
    name: "arise_provider_profile_delete",
    operation: "provider_profile_delete",
    shape: { provider: id, profile: id },
    run: (a) => unwrap(c.providers[":id"].profiles[":profile"].$delete({ param: { id: a.provider, profile: a.profile } })),
  });
  register(ctx, {
    name: "arise_provider_connection_get",
    operation: "provider_connection_get",
    shape: { id, kind: z.enum(["oauth", "command"]), attempt: id },
    run: (a) =>
      privateOperation(async () => providerStatus(await unwrap(c.providers[":id"].connection[":kind"][":attempt"].$get({ param: a })))),
  });
  register(ctx, {
    name: "arise_provider_connection_cancel",
    operation: "provider_connection_cancel",
    shape: { id, kind: z.enum(["oauth", "command"]), attempt: id },
    run: (a) =>
      privateOperation(async () => {
        await unwrap(c.providers[":id"].connection[":kind"][":attempt"].$delete({ param: a }));
        return { ok: true };
      }),
  });
}
