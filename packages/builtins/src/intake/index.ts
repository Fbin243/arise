import { API_VERSION, type AriseClient, type BusEvent, type Module, z } from "@arise/sdk";
import type { BuiltinService, ServiceHandle } from "../service.js";
import { DISPATCH_EVENT, routeAction } from "./route-action.js";

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export type DispatchHost = Pick<AriseClient, "quest" | "questEvent" | "notify">;

export async function dispatchQuest(host: DispatchHost, event: BusEvent): Promise<void> {
  const p = event.payload;
  const parent = str(p.quest);
  try {
    const text = await host.quest(str(p.prompt), {
      pipeline: str(p.pipeline),
      facts: recordOf(p.facts),
      parent,
    });
    host.questEvent(parent, "intake_dispatched", text);
  } catch (e) {
    const text = `could not start ${str(p.pipeline)}: ${message(e)}`;
    host.questEvent(parent, "intake_dispatch_failed", text);
    await host.notify({ questId: parent, kind: "failed", text });
  }
}

function setupIntake(host: AriseClient): Promise<ServiceHandle> {
  const off = host.onEvent(DISPATCH_EVENT, (event) => {
    dispatchQuest(host, event).catch((e: unknown) => host.log.warn(`intake dispatch: ${message(e)}`));
  });
  return Promise.resolve({
    stop: () => {
      off();
      return Promise.resolve();
    },
  });
}

export const intake: Module = {
  id: "intake",
  apiVersion: API_VERSION,
  description: "Orchestrator that clarifies every request and routes it to the right pipeline, with a general pipeline as fallback",
  actions: [routeAction],
  events: {
    [DISPATCH_EVENT]: z
      .object({
        quest: z.string(),
        pipeline: z.string(),
        title: z.string(),
        prompt: z.string(),
        facts: z.record(z.unknown()),
      })
      .passthrough(),
  },
};

export const intakeService: BuiltinService = (host) => setupIntake(host);
