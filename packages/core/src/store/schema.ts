import type { Generated } from "kysely";
import type {
  JobsTable,
  SemaphoreHoldsTable,
  SubscriptionsTable,
  TriggerRunsTable,
  TriggerWhenTable,
  TriggersTable,
  WaitBindingsTable,
  WaitCandidatesTable,
} from "./durable-tables.js";

export type StepStatus = "pending" | "running" | "success" | "fail" | "changes" | "wait" | "halted" | "timeout";
export type StepStateName =
  | "pending"
  | "ready"
  | "running"
  | "succeeded"
  | "failed"
  | "retry_wait"
  | "paused"
  | "waiting"
  | "needs_human"
  | "skipped"
  | "cancelled";
export type WatchOrigin = "background" | "agent" | "user";
export type WatchStatus = "active" | "stopped" | "expired" | "failed";
export type WatchRunStatus = "running" | "success" | "silent" | "done" | "fail";
export type RunTrigger = "scheduled" | "manual" | "webhook" | "quest";
export type RunStatus = "running" | "success" | "fail" | "skipped" | "silent" | "done";

export interface ReposTable {
  id: string;
  path: string;
  name: string;
  slug: string | null;
  created_at: number;
}

export interface QuestsTable {
  id: string;
  repo_id: string | null;
  title: string;
  prompt: string;
  slug: string | null;
  ref: string | null;
  workdir: string | null;
  stage: Generated<string>;
  activity: Generated<string>;
  terminated: Generated<number>;
  completed: Generated<number>;
  needs_human: Generated<number>;
  needs_human_reason: string | null;
  session_id: string | null;
  fix_loops: Generated<number>;
  published: Generated<number>;
  created_at: number;
  started_at: number | null;
  updated_at: number;
  wait_since: number | null;
  pipeline: Generated<string>;
}

export interface QuestStepsTable {
  quest_id: string;
  step_id: string;
  status: Generated<StepStatus>;
  attempts: Generated<number>;
  detail: string | null;
  output_file: Generated<string | null>;
  output_chars: Generated<number | null>;
  updated_at: number;
  entered_at: number | null;
}

export interface QuestFactsTable {
  quest_id: string;
  key: string;
  value: string;
  updated_at: number;
}

export interface QuestEventsTable {
  id: string;
  quest_id: string;
  kind: string;
  detail: string;
  ts: number;
}

export interface QuestLinksTable {
  parent_id: string;
  child_id: string;
  kind: string;
}

export interface QuestLabelsTable {
  quest_id: string;
  key: string;
  value: string;
}

export interface StepStateTable {
  quest_id: string;
  step_id: string;
  attempts: Generated<number>;
  loops: Generated<number>;
  waiting_since: number | null;
  paused_until: number | null;
  session_id: string | null;
  data_json: Generated<string>;
  state: Generated<StepStateName>;
}

export interface StepTransitionsTable {
  id: Generated<number>;
  quest_id: string;
  step_id: string;
  from: StepStateName;
  to: StepStateName;
  event: string;
  at: number;
}

export interface StepOutputsTable {
  snapshot: Generated<number>;
  quest_id: string;
  step_id: string;
  attempt: number;
  json: string;
}

export interface CostsTable {
  id: string;
  quest_id: string;
  agent: string;
  usd: number;
  tokens: number;
  created_at: number;
  model: string | null;
  step: string | null;
  session_id: string | null;
}

export interface EventsTable {
  id: string;
  name: string;
  key: string | null;
  key_label: Generated<string | null>;
  payload: string;
  source: string;
  created_at: number;
  published_at: number | null;
}

export interface DeliveriesTable {
  id: string;
  received_at: number;
}

export interface ChangeLogTable {
  seq: Generated<number>;
  entity: string;
  entity_id: string;
  op: string;
  ts: number;
}

export interface CronStateTable {
  job_key: string;
  schedule: string | null;
  next_run_at: number | null;
  last_run_at: number | null;
  done: Generated<number>;
  state: string | null;
}

export interface CronRunsTable {
  id: string;
  job_key: string;
  job_id: string;
  trigger: RunTrigger;
  status: RunStatus;
  started_at: number;
  finished_at: number | null;
  detail: Generated<string>;
  events: Generated<number>;
}

export interface WebhookDeliveriesTable {
  id: string;
  webhook_id: string;
  received_at: number;
  status: string;
  detail: Generated<string>;
  events: Generated<number>;
  actions: Generated<number>;
}

export interface WatchInstancesTable {
  id: string;
  key: string | null;
  watcher_id: string;
  params: Generated<string>;
  origin: WatchOrigin;
  quest_id: string | null;
  session_id: string | null;
  deliver: string | null;
  every_ms: number;
  expires_at: number | null;
  state: Generated<string>;
  status: Generated<WatchStatus>;
  stop_reason: string | null;
  last_run_at: number | null;
  last_error: string | null;
  runs: Generated<number>;
  failures: Generated<number>;
  unhealthy_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface AgentSessionsTable {
  session_id: string;
  runtime: string;
  quest_id: string;
  created_at: number;
}

export interface ChatsTable {
  id: string;
  agent: string;
  title: string;
  runtime: string | null;
  session_id: string | null;
  quest_id: string | null;
  origin: Generated<string>;
  closed_at: number | null;
  pinned_at: number | null;
  done_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface ChatMessagesTable {
  id: Generated<number>;
  chat_id: string;
  role: string;
  text: string;
  cost_usd: Generated<number>;
  tokens: Generated<number>;
  files_json: string | null;
  created_at: number;
}

export interface Schema {
  catalogs: { id: string; source: string; fetched_at: number; payload_json: string };
  agent_sessions: AgentSessionsTable;
  chats: ChatsTable;
  chat_messages: ChatMessagesTable;
  repos: ReposTable;
  quests: QuestsTable;
  quest_steps: QuestStepsTable;
  quest_facts: QuestFactsTable;
  quest_events: QuestEventsTable;
  quest_links: QuestLinksTable;
  quest_labels: QuestLabelsTable;
  step_state: StepStateTable;
  step_transitions: StepTransitionsTable;
  step_outputs: StepOutputsTable;
  costs: CostsTable;
  events: EventsTable;
  deliveries: DeliveriesTable;
  change_log: ChangeLogTable;
  cron_state: CronStateTable;
  cron_runs: CronRunsTable;
  webhook_deliveries: WebhookDeliveriesTable;
  watch_instances: WatchInstancesTable;
  jobs: JobsTable;
  subscriptions: SubscriptionsTable;
  triggers: TriggersTable;
  wait_bindings: WaitBindingsTable;
  wait_candidates: WaitCandidatesTable;
  trigger_when: TriggerWhenTable;
  trigger_runs: TriggerRunsTable;
  semaphore_holds: SemaphoreHoldsTable;
}
