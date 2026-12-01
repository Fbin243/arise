import { ApiError, unwrap } from "@arise/client";
import { z } from "zod";
import { consumePrivate, privateOperation, secretReference } from "./private-input.js";
import { id, register, type ToolContext } from "./tools.js";

const status = z.object({ status: z.enum(["pending", "complete", "failed", "expired"]) });
const attempt = z.object({
  attemptId: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
  kind: z.enum(["oauth", "command"]).optional(),
  needsCode: z.boolean().optional(),
});

export function providerStatus(value: unknown) {
  return { ...status.parse(value), actionNeeded: true, message: "Authentication details are available only in dashboard" };
}

function providerAttempt(value: unknown) {
  return {
    attempt: attempt.parse(value),
    actionNeeded: true,
    message: "Continue authentication in dashboard; private URLs and instructions withheld",
  };
}

export function registerProviderTools(ctx: ToolContext): void {
  const c = ctx.api.api.providers[":id"];
  register(ctx, {
    name: "arise_provider_key_set",
    operation: "provider_key_set",
    shape: { id, secretRef: secretReference },
    run: (a) =>
      privateOperation(async () => {
        await unwrap(c.key.$post({ param: { id: a.id }, json: { key: await consumePrivate(ctx, a.secretRef) } }));
        return { ok: true };
      }),
  });
  register(ctx, {
    name: "arise_provider_oauth_start",
    operation: "provider_oauth_start",
    shape: { id, methodId: id },
    run: (a) =>
      privateOperation(async () => providerAttempt(await unwrap(c.oauth.$post({ param: { id: a.id }, json: { methodId: a.methodId } })))),
  });
  register(ctx, {
    name: "arise_provider_oauth_status",
    operation: "provider_oauth_status",
    shape: { id, attempt: id },
    run: (a) => privateOperation(async () => providerStatus(await unwrap(c.oauth[":attempt"].$get({ param: a })))),
  });
  register(ctx, {
    name: "arise_provider_oauth_complete",
    operation: "provider_oauth_complete",
    shape: { id, attempt: id, codeRef: secretReference.optional() },
    run: (a) =>
      privateOperation(async () => {
        const json = a.codeRef === undefined ? {} : { code: await consumePrivate(ctx, a.codeRef) };
        await unwrap(c.oauth[":attempt"].complete.$post({ param: { id: a.id, attempt: a.attempt }, json }));
        return { ok: true };
      }),
  });
  registerConnect(ctx);
}

function registerConnect(ctx: ToolContext): void {
  register(ctx, {
    name: "arise_provider_connect",
    operation: "provider_connect",
    shape: {
      id,
      kind: z.enum(["key", "oauth", "command", "external"]),
      methodId: id,
      label: z.string().trim().min(1).max(120).optional(),
      replaceProfile: id.optional(),
      keyRef: secretReference.optional(),
      answerRef: secretReference.optional(),
    },
    run: ({ id: provider, keyRef, answerRef, ...body }) =>
      privateOperation(async () => {
        if ((body.kind === "key") !== (keyRef !== undefined)) throw new ApiError("Key connection requires a private key reference", 400);
        const key = keyRef === undefined ? {} : { key: await consumePrivate(ctx, keyRef) };
        const answer =
          answerRef === undefined
            ? {}
            : {
                answer: z
                  .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
                  .parse(JSON.parse(await consumePrivate(ctx, answerRef))),
              };
        const result = await unwrap(
          ctx.api.api.providers[":id"].connect.$post({ param: { id: provider }, json: { ...body, ...key, ...answer } }),
        );
        if (result.attempt === null) return { ok: true };
        return providerAttempt(result.attempt);
      }),
  });
}
