import { observeUpgradeEvents, requireUpgradeCapability, unwrap } from "@arise/client";
import { defineCommand } from "citty";
import { z } from "zod";
import type { AriseApi } from "./api.js";
import { readInput } from "./input.js";
import { recordResult, requirePrivateConfirmation } from "./output.js";
import { runObservation } from "./stream-command.js";

const operationId = z.string().regex(/^[A-Za-z0-9-]{3,64}$/);
const channel = z.enum(["stable", "prerelease"]);
const token = z.string().min(1).max(128);
const inspectBody = z.strictObject({
  target: z.string().trim().min(1).optional(),
  channel: channel.optional(),
  preview: z.boolean().optional(),
});
const applyBody = z.strictObject({ inspectionToken: token, confirm: token, idempotencyKey: token });
const idArg = { id: { type: "positional", required: true, description: "Exact operation ID" } } as const;
const inputArg = { input: { type: "string", required: true, description: "Exact JSON request file, or - for stdin" } } as const;

async function result(run: () => Promise<unknown>): Promise<void> {
  const data = await run();
  recordResult(data);
  console.log(JSON.stringify(data));
}

function requestCommand(client: AriseApi, operation: "inspect" | "apply") {
  return defineCommand({
    args: inputArg,
    async run({ args }) {
      const input = await readInput(args.input);
      await result(async () => {
        if (operation === "inspect") {
          const json = inspectBody.parse(input);
          await requirePrivateConfirmation("upgrade_inspect", json);
          await requireUpgradeCapability(client.hc);
          return unwrap(client.hc.api.upgrade.inspect.$post({ json }));
        }
        const json = applyBody.parse(input);
        await requirePrivateConfirmation("upgrade_apply", json);
        await requireUpgradeCapability(client.hc);
        return unwrap(client.hc.api.upgrade.apply.$post({ json }));
      });
    },
  });
}

function operationCommand(client: AriseApi, cancel: boolean) {
  return defineCommand({
    args: idArg,
    async run({ args }) {
      const param = { id: operationId.parse(args.id) };
      await result(async () => {
        if (cancel) await requirePrivateConfirmation("upgrade_operation_cancel", param);
        await requireUpgradeCapability(client.hc);
        const resource = client.hc.api.upgrade.operations[":id"];
        return cancel ? unwrap(resource.cancel.$post({ param, json: {} })) : unwrap(resource.$get({ param }));
      });
    },
  });
}

function eventsCommand(client: AriseApi) {
  return defineCommand({
    args: {
      ...idArg,
      after: { type: "string", description: "Native replay cursor; gaps return snapshot, not guaranteed replay" },
      timeout: { type: "string", default: "5", description: "Deadline seconds (1..30)" },
      "max-events": { type: "string", default: "100", description: "Maximum frames (1..200)" },
    },
    async run({ args }) {
      const id = operationId.parse(args.id);
      const after = args.after === undefined ? undefined : z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).parse(args.after);
      await runObservation((signal, emit) =>
        observeUpgradeEvents(
          client.hc,
          { id, ...(after === undefined ? {} : { after }) },
          { signal, timeoutSec: Number(args.timeout), maxEvents: Number(args["max-events"]) },
          emit,
        ),
      );
    },
  });
}

export function upgradeCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "upgrade", description: "Capability-gated daemon upgrade operations; no automatic install, retry or approval" },
    subCommands: {
      version: defineCommand({ run: () => result(() => unwrap(client.hc.api.version.$get())) }),
      check: defineCommand({
        args: {
          channel: { type: "string", default: "stable", description: "stable or prerelease" },
          refresh: { type: "boolean", description: "Refresh release discovery" },
        },
        async run({ args }) {
          const query = { channel: channel.parse(args.channel), refresh: args.refresh ? ("true" as const) : ("false" as const) };
          await requirePrivateConfirmation("upgrade_check", query);
          await result(async () => {
            await requireUpgradeCapability(client.hc);
            return unwrap(client.hc.api.upgrade.check.$get({ query }));
          });
        },
      }),
      inspect: requestCommand(client, "inspect"),
      apply: requestCommand(client, "apply"),
      get: operationCommand(client, false),
      cancel: operationCommand(client, true),
      events: eventsCommand(client),
    },
  });
}
