import type { ActivityLine, AgentEvent } from "@arise/sdk/ports";
import { ACTIVITY_EVENT_TYPES, toActivity, toAgentEvent, type createActivityState, type ActivityEvent } from "./activity.js";
import type { Host } from "../opencode-client.js";
import { isAuthError, isQuotaError } from "../provider-profiles.js";
import { claudeQuota } from "../claude-quota.js";

const COMPACTION_ENDED = "session.compaction.ended";

export interface Owner {
  questId: string;
  agent: string;
  provider?: string;
  credential?: string;
  rotation?: Promise<string | undefined>;
  reported?: Map<string, Promise<string | undefined>>;
  questions?: number;
  questionLimit?: number;
  sealQuestions?: () => Promise<void>;
}

function sessionOf(event: { data?: unknown }): string | undefined {
  const data = event.data;
  if (typeof data !== "object" || data === null) return undefined;
  const rec = data as Record<string, unknown>;
  return typeof rec["sessionID"] === "string" ? rec["sessionID"] : undefined;
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isActivityEvent(event: { type: string }): event is ActivityEvent {
  return (ACTIVITY_EVENT_TYPES as readonly string[]).includes(event.type);
}

export interface Watch {
  owners: Map<string, Owner>;
  buffers: Map<string, { push(item: AgentEvent): void }>;
  touched: Map<string, number>;
  toolNames: Map<string, string>;
  activityState: ReturnType<typeof createActivityState>;
  agentState: ReturnType<typeof createActivityState>;
  emit: ((line: ActivityLine) => void) | undefined;
  compacted: (sessionID: string) => Promise<void>;
}

function noteActivity(event: ActivityEvent, id: string | undefined, watch: Watch): void {
  const mapped = toActivity(event, watch.activityState);
  if (mapped !== null && watch.emit !== undefined) {
    const owner = watch.owners.get(mapped.sessionID);
    if (owner !== undefined && mapped.text.trim() !== "") watch.emit({ ...owner, kind: mapped.kind, text: mapped.text, ts: mapped.ts });
  }
  const agentEvent = toAgentEvent(event, watch.agentState);
  if (agentEvent !== null && id !== undefined && agentEvent.type !== "error") watch.buffers.get(id)?.push(agentEvent);
}

async function noteQuota(host: Host, event: ActivityEvent, watch: Watch): Promise<boolean> {
  if (event.type !== "session.retry.scheduled" && event.type !== "session.step.failed") return false;
  const owner = watch.owners.get(event.data.sessionID);
  const error = owner?.provider === "claude-agent" ? claudeQuota(event.data.error) : event.data.error;
  if (owner?.provider && owner.credential && isAuthError(error)) await host.reportProviderAuth?.(owner.provider, owner.credential);
  if (!isQuotaError(error)) return false;
  if (!owner?.provider || !owner.credential || host.reportProviderQuota === undefined) return false;
  const reported = owner.reported ?? new Map<string, Promise<string | undefined>>();
  owner.reported = reported;
  const known = reported.get(event.data.assistantMessageID);
  const rotation = known ?? host.reportProviderQuota(owner.provider, error, owner.credential);
  if (known === undefined) {
    reported.set(event.data.assistantMessageID, rotation);
    owner.rotation = rotation;
  }
  const switched = await rotation;
  return owner.provider !== "claude-agent" && switched !== undefined;
}

async function noteQuestion(event: ActivityEvent, watch: Watch): Promise<void> {
  if (event.type === "session.tool.input.started") {
    watch.toolNames.set(event.data.id, event.data.name);
    return;
  }
  if (event.type !== "session.tool.called") return;
  const name = watch.toolNames.get(event.data.id);
  watch.toolNames.delete(event.data.id);
  if (name !== "question") return;
  const owner = watch.owners.get(event.data.sessionID);
  if (owner === undefined) return;
  owner.questions = (owner.questions ?? 0) + 1;
  if (owner.questions >= (owner.questionLimit ?? 10)) await owner.sealQuestions?.();
}

async function handleEvent(host: Host, watch: Watch, event: { type: string; data?: unknown }): Promise<void> {
  const id = sessionOf(event);
  if (id !== undefined) watch.touched.set(id, Date.now());
  if (event.type === COMPACTION_ENDED && id !== undefined) await watch.compacted(id);
  if (!isActivityEvent(event)) return;
  await noteQuota(host, event, watch);
  await noteQuestion(event, watch);
  noteActivity(event, id, watch);
}

export function watchActivity(host: Host, watch: Watch): void {
  void (async () => {
    const stream = host.event.subscribe({ types: [...ACTIVITY_EVENT_TYPES, COMPACTION_ENDED] });
    for await (const event of stream) {
      if (event.type !== "server.connected") await handleEvent(host, watch, event);
    }
  })().then(undefined, (err: unknown) => {
    watch.emit?.({ questId: "", agent: "opencode", kind: "error", text: errorText(err), ts: Date.now() });
  });
}
