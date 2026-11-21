export interface JobsTable {
  id: string;
  kind: string;
  payload: string;
  run_at: number;
  lease_owner: string | null;
  lease_until: number | null;
  attempts: number;
  dedupe_key: string | null;
  next_run_at: number | null;
  next_payload: string | null;
  failed: number;
  last_error: string | null;
}

export interface SubscriptionsTable {
  id: string;
  quest_id: string;
  step_id: string;
  event_name: string;
  correlation_key: string | null;
  match_expr: string;
  cursor: number;
}

export interface TriggersTable {
  id: string;
  source: string;
  when_json: string;
  if_expr: string | null;
  filter_script: string | null;
  dedupe_key: string | null;
  debounce_ms: number | null;
  max_wait_ms: number | null;
  rate_limit: string | null;
  concurrency: number | null;
  then_json: string;
  wait_token: string | null;
}

export interface WaitBindingsTable {
  token: string;
  quest_id: string;
  step_id: string;
  cursor: number;
  watch_json: string;
}

export interface WaitCandidatesTable {
  token: string;
  trigger_id: string;
  event_id: string;
  outcome: "success" | "fail";
}

export interface TriggerWhenTable {
  trigger_id: string;
  event_name: string;
}

export interface TriggerRunsTable {
  trigger_id: string;
  event_id: string;
  dedupe_key: string;
  status: string;
  at: number;
}

export interface SemaphoreHoldsTable {
  id: string;
  key: string;
  holder: string;
  until: number | null;
}
