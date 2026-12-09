import { DoctorConfigSchema } from "@arise/builtins";
import type { z } from "zod";
import type { QuestService } from "./quest-service.js";

export const MONITOR_ORIGIN = "monitor";
export const MONITOR_EVENT = "arise.monitor.incident";
const DAY_MS = 24 * 60 * 60 * 1000;

type MonitorSettings = z.output<typeof DoctorConfigSchema>["monitor"];
export type IncidentKind = MonitorSettings["triggers"][number];
type Autonomy = MonitorSettings["autonomy"];

export interface Incident {
  kind: IncidentKind;
  key: string;
  questId: string | null;
  title: string;
  detail: string;
}

export type MonitorOutcome =
  | { state: "opened" | "continued"; chat: string }
  | { state: "disabled" | "ignored" | "duplicate" | "over_budget" };

const AUTONOMY: Record<Autonomy, string> = {
  observe:
    "Autonomy: observe. Diagnose only. Do not change anything: no quest controls, no configuration, pipeline or file edits. Report the cause, the evidence and the fix you propose.",
  safe: "Autonomy: safe. You may run reversible recoveries such as retrying, resuming or advancing a quest. Never approve or answer questions on the user's behalf. Before anything destructive or hard to undo (stopping or deleting quests, editing code, pipelines or configuration, deleting data, pushing), describe it and wait for the user's reply in this chat.",
  full: "Autonomy: full. Fix the problem end to end with your tools, including configuration, pipeline or code changes, then verify the fix. Never delete user data.",
};

const KIND: Record<IncidentKind, string> = {
  stuck: "A quest looks stuck",
  waiting: "A quest has been waiting for too long",
  checks: "System checks are failing",
  runtime: "The agent runtime has a problem",
  failed: "A quest failed",
};

export function incidentPrompt(incident: Incident, autonomy: Autonomy): string {
  const quest = incident.questId === null ? "" : `\nQuest: ${incident.questId} (inspect it with \`arise show ${incident.questId}\`).`;
  return [
    `${KIND[incident.kind]}: ${incident.title}.${quest}`,
    `Details:\n${incident.detail}`,
    AUTONOMY[autonomy],
    "Find the cause with the arise CLI, MCP tools and your skills. When nothing needs to change, say so and stop. End with a short summary of what you found and did.",
  ].join("\n\n");
}

export class ChatMonitor {
  constructor(private readonly engine: QuestService) {}

  settings(): MonitorSettings | null {
    const parsed = DoctorConfigSchema.safeParse(this.engine.config.base.config.modules["doctor"] ?? {});
    return parsed.success && parsed.data.monitor.enabled ? parsed.data.monitor : null;
  }

  report(incident: Incident, now: number = Date.now()): MonitorOutcome {
    const settings = this.settings();
    if (settings === null) return { state: "disabled" };
    if (!settings.triggers.includes(incident.kind)) return { state: "ignored" };
    const { store } = this.engine;
    if (store.events.byKey(MONITOR_EVENT, incident.key) !== undefined) return { state: "duplicate" };
    if (store.chats.costSince(now - DAY_MS, MONITOR_ORIGIN) >= settings.dailyCostUsd) return { state: "over_budget" };
    this.engine.bus.emit(MONITOR_EVENT, { ...incident }, { key: incident.key, source: "monitor" });
    const text = incidentPrompt(incident, settings.autonomy);
    const open = this.openFor(incident.questId, settings.maxCostUsd);
    if (open !== undefined) {
      this.engine.chats.send(open, text);
      return { state: "continued", chat: open };
    }
    const chat = this.engine.chats.create({
      agent: settings.agent,
      title: `${KIND[incident.kind]}: ${incident.title}`,
      text,
      questId: incident.questId ?? undefined,
      origin: MONITOR_ORIGIN,
    });
    return { state: "opened", chat: chat.id };
  }

  private openFor(questId: string | null, maxCostUsd: number): string | undefined {
    if (questId === null) return undefined;
    const { chats } = this.engine.store;
    return chats.list({ questId }).find((c) => c.origin === MONITOR_ORIGIN && c.closedAt === null && chats.cost(c.id) < maxCostUsd)?.id;
  }
}
