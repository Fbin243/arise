import { API_VERSION, type BusEvent, type Host, type IntegrationHandle, defineIntegration, z } from "@arise/sdk";
import { DISPATCH_EVENT, routeStep } from "./route-step.js";

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function recordOf(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export type DispatchHost = Pick<Host, "quest" | "questEvent" | "notify">;

export async function dispatchQuest(host: DispatchHost, event: BusEvent): Promise<void> {
  const p = event.payload;
  const parent = str(p.quest);
  const repo = str(p.repo);
  try {
    const text = await host.quest(str(p.prompt), {
      pipeline: str(p.pipeline),
      facts: recordOf(p.facts),
      ...(repo === "" ? {} : { repo }),
    });
    host.questEvent(parent, "intake_dispatched", text);
  } catch (e) {
    const text = `could not start ${str(p.pipeline)}: ${message(e)}`;
    host.questEvent(parent, "intake_dispatch_failed", text);
    await host.notify({ questId: parent, kind: "failed", text });
  }
}

function setupIntake(host: Host): Promise<IntegrationHandle> {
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

export const integration = defineIntegration({
  id: "intake",
  apiVersion: API_VERSION,
  description: "Orchestrator that clarifies every request and routes it to the right pipeline, with a general pipeline as fallback",
  defaultPipeline: "intake",
  steps: { "intake.route": routeStep },
  events: {
    [DISPATCH_EVENT]: z
      .object({
        quest: z.string(),
        pipeline: z.string(),
        repo: z.string(),
        title: z.string(),
        prompt: z.string(),
        facts: z.record(z.unknown()),
      })
      .passthrough(),
  },
  setup: (host) => setupIntake(host),
});
