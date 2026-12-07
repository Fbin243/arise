import type { SurfaceOperationId } from "../packages/client/src/surface-catalog.js";

export interface ParityMapping {
  operation: SurfaceOperationId;
  command: string[];
  arguments: string[];
  mcp: string;
  mcpSelectors: Record<string, string>;
  alternateCommands: string[][];
  gaps: string[];
  transportException?: string;
}

type Review = readonly [string, string, ...string[]];

const reviewed = {
  daemon_version: ["upgrade version", ""],
  upgrade_check: ["upgrade check", "--channel <channel> --refresh"],
  upgrade_inspect: ["upgrade inspect", "--input <json-file|->"],
  upgrade_apply: ["upgrade apply", "--input <json-file|->"],
  upgrade_operation_get: ["upgrade get", "<id>"],
  upgrade_operation_cancel: ["upgrade cancel", "<id>"],
  upgrade_events_observe: ["upgrade events", "<id> --after <seq> --timeout <seconds> --max-events <count>"],
  system_health: ["system health", ""],
  system_status: ["system status", ""],
  system_stop: ["system stop", ""],
  system_resume: ["system resume", ""],
  janitor_status: ["janitor status", ""],
  janitor_dry_run: ["janitor", "--dry-run"],
  janitor_run: ["janitor run", ""],
  daemon_restart: ["daemon restart", ""],
  events_observe: ["events", "--follow --timeout <seconds> --max-events <count>"],
  doctor_get: ["doctor get", "--cached"],
  doctor_scan: ["doctor scan", ""],
  metrics_get: ["metrics", "--format <json|prometheus>"],
  dashboard_login: ["dashboard", ""],
  config_schema: ["config schema", ""],
  config_get: ["config get", "--scope <scope> --repo <repo>"],
  config_set: ["config set", "--scope <scope> --repo <repo> --input <json-file|->"],
  key_list: ["key list", ""],
  key_set: ["key set", "<name> --stdin"],
  key_delete: ["key delete", "<name>"],
  daemon_logs_get: ["logs", "--tail <tail> --level <level>"],
  daemon_logs_observe: ["logs stream", "--follow --timeout <seconds> --max-events <count> --level <level>"],
  analytics_get: ["analytics", "--from <from> --to <to> --groupBy <group> --repo <repo>"],
  session_list: ["sessions", "--q <text> --repo <repo> --quest <questId> --limit <limit>"],
  model_list: ["model", ""],
  model_prices_get: ["model prices", ""],
  provider_list: ["provider list", ""],
  provider_key_set: ["login", "<provider> --key-stdin"],
  provider_oauth_start: ["provider oauth start", "<provider> --method <methodId>"],
  provider_oauth_status: ["provider oauth status", "<provider> <attempt>"],
  provider_oauth_complete: ["provider oauth complete", "<provider> <attempt> --code-stdin"],
  provider_connect: [
    "provider connect",
    "<provider> --kind <kind> --method <methodId> --label <label> --replace-profile <profile> --stdin",
  ],
  provider_connection_get: ["provider connection", "<provider> <attempt> --kind <kind>"],
  provider_connection_cancel: ["provider cancel", "<provider> <attempt> --kind <kind>"],
  provider_profile_list: ["profile list", ""],
  provider_profile_settings_get: ["profile settings get", ""],
  provider_profile_settings_set: ["profile settings set", "--auto-switch <true|false>"],
  provider_profile_activate: ["profile activate", "<provider> <profile>"],
  provider_profile_rename: ["profile rename", "<provider> <profile> --label <label>"],
  provider_profile_delete: ["profile delete", "<provider> <profile>"],
  repo_list: ["repo list", ""],
  repo_add: ["repo add", "<path>"],
  quest_list: ["status", ""],
  quest_get: ["show", "<id>"],
  quest_activity: ["quest activity", "<id> --limit <limit>"],
  quest_steps: ["quest steps", "<id>"],
  quest_timeline: ["quest timeline", "<id>"],
  quest_transcript: ["quest transcript", "<id>"],
  request_submit: ["quest submit", "--input <json-file|->"],
  route_test: ["route test-input", "--input <json-file|->"],
  route_list: ["route list", "--repo <repo>"],
  quest_signal: ["quest signal", "<id> --input <json-file|->"],
  quest_decide: ["decide", "<id> <choice> --note <note>"],
  quest_message: ["message", "<id> <text>"],
  quest_stop: ["stop", "<id> --reason <reason>"],
  quest_restart: ["restart", "<id> --from-start"],
  quest_pause: ["pause", "<id> --reason <reason>"],
  quest_unpause: ["unpause", "<id>"],
  quest_interrupt: ["interrupt", "<id> --reason <reason>"],
  step_retry: ["step retry", "<id> <step>"],
  step_skip: ["step skip", "<id> <step> --reason <reason>"],
  step_goto: ["step goto", "<id> <step> --text <text>"],
  quest_facts_set: ["facts", "<id> --file <json-file> --set <key=json> --replace"],
  runtime_forms_list: ["quest forms list", "<id> --session <session>"],
  runtime_form_reply: ["quest forms reply", "<id> --session <session> --form <form> --input <json-file|->"],
  agent_ask: ["ask", "<agent> --quest <quest> --message <message> --key <key> --no-wait"],
  agent_ask_get: ["dialogue get", "<id>"],
  worktree_list: ["worktree list", "<id>"],
  worktree_use: ["worktree use", "<id> <target> --yes"],
  workdir_changes: ["quest changes", "<id> --range <range>"],
  workdir_ranges: ["quest ranges", "<id>"],
  workdir_patch: ["quest patch", "<id> --path <path> --range <range>"],
  workdir_editor: ["quest editor", "<id> --path <path>"],
  workdir_tree: ["quest tree", "<id> --path <path>"],
  workdir_diff: ["quest diff", "<id> --path <path> --from <path> --context <lines> --ws"],
  workdir_file: ["quest file", "<id> --path <path> --rev <work|head|base>"],
  workdir_snapshots: ["quest snapshots", "<id>"],
  workdir_revert: [
    "quest revert",
    "<id> --path <paths> --to <head|base> --hunks <ids> --context <lines> --input <json-file|-> --notify --yes",
  ],
  workdir_undo: ["quest undo", "<id> --snapshot <snapshot> --notify"],
  pipeline_run: ["pipeline run", "<id> --input <json-file|->"],
  guardrail_list: ["guardrail list", "--repo <repo>"],
  guardrail_get: ["guardrail get", "<id> --repo <repo>"],
  guardrail_save: ["guardrail save", "<id> --scope <scope> --repo <repo> --input <json-file|->"],
  guardrail_set_enabled: ["guardrail enable", "<id> --scope <scope> --repo <repo>"],
  guardrail_delete: ["guardrail delete", "<id> --scope <scope> --repo <repo>"],
  guardrail_test: ["guardrail test", "<id> --repo <repo> --input <json-file|->"],
  cron_list: ["cron list", ""],
  cron_run: ["cron run", "<id>"],
  cron_history: ["cron history", "<id> --limit <limit>"],
  webhook_list: ["webhook list", ""],
  webhook_deliveries: ["webhook deliveries", "<id> --limit <limit>"],
  webhook_validate: ["webhook validate", "<id> --repo <repo>"],
  webhook_test: ["webhook test", "<id> --input <json-file|->"],
  script_test: ["script test", "<path> --kind <kind> --input <json-file> --arg <arg> --env <key=value> --repo <repo> --timeout <seconds>"],
  compiled_trigger_list: ["trigger compiled", ""],
  channel_target_list: ["channel targets", ""],
  channel_result_list: ["channel results", ""],
  watcher_list: ["watch watchers", ""],
  watch_list: ["watch list", "--status <status> --quest <quest> --watcher <watcher>"],
  watch_get: ["watch get", "<id>"],
  watch_add: ["watch add", "--input <json-file|->"],
  watch_remove: ["watch rm", "<id>"],
  watch_run: ["watch run", "<id>"],
  watch_resume: ["watch resume", "<id> --ttl <ttlMin>"],
  watch_reset: ["watch reset", "<id>"],
  watch_history: ["watch history", "<id> --limit <limit>"],
  integration_list: ["integration list", "--scope <scope> --repo <repo>"],
  integration_get: ["integration get", "<id> --scope <scope> --repo <repo>"],
  integration_set_enabled: ["integration enable", "<id> --scope <scope> --repo <repo>"],
  integration_config_set: ["integration config-set", "<id> --scope <scope> --repo <repo> --input <json-file|->"],
  pack_list: ["pack list", "--project --repo <repo>"],
  pack_get: ["pack get", "<owner/name> --scope <scope> --repo <repo>"],
  pack_outdated: ["pack outdated", "--project --repo <repo>"],
  pack_verify: ["pack verify", "--project --repo <repo>"],
  pack_search: ["pack search", "<query> --index <index> --github"],
  pack_inspect: ["pack inspect", "<source> --scope <scope> --repo <repo>"],
  pack_update_review: ["pack update-review", "<owner/name> --scope <scope> --repo <repo>"],
  pack_restore_review: ["pack restore-review", "--scope <scope> --repo <repo>"],
  pack_install: ["pack install", "--input <json-file|->"],
  pack_cancel: ["pack cancel", "--input <json-file|->"],
  pack_settings_set: ["pack settings-set", "<owner/name> --scope <scope> --repo <repo> --input <json-file|->"],
  pack_remove: ["pack remove", "<owner/name> --project --repo <repo> --force"],
  pack_validate: ["pack validate", "<path>"],
  pack_test: ["pack test", "<path>"],
  pack_publish: ["pack publish", "<path> --tag <tag> --dry-run"],
  registry_init: ["init", "<path> --scope <scope> --repo <repo> --model <model>"],
  registry_validate: ["config validate", "<path> --scope <scope> --repo <repo>"],
  schema_list: ["schema list", ""],
  schema_get: ["schema get", "<concept>"],
  definition_list: ["definition list", "--kind <kind> --scope <scope> --repo <repo> --limit <limit>"],
  definition_get: ["definition get", "<id> --kind <kind> --scope <scope> --repo <repo>"],
  definition_save: ["definition save", "<id> --kind <kind> --scope <scope> --repo <repo> --input <json-file|->"],
  definition_delete: ["definition delete", "<id> --kind <kind> --scope <scope> --repo <repo>"],
  script_file_list: ["script file list", "--scope <scope> --repo <repo> --limit <limit>"],
  script_file_get: ["script file get", "<id> --scope <scope> --repo <repo>"],
  script_file_save: [
    "script file save",
    "<id> --scope <scope> --repo <repo> --input <json-file|-> --file <source> --executable <true|false>",
  ],
  script_file_delete: ["script file delete", "<id> --scope <scope> --repo <repo>"],
  quest_summary_page: ["quest page", "--limit <limit> --q <text> --after <id> --repo <repo>"],
  quest_identity_resolve: ["quest resolve", "<prefix>"],
  quest_transcript_page: [
    "quest transcript-page",
    "<id> --session <session> --limit <limit> --max-bytes <bytes> --deadline <milliseconds> --cursor <cursor>",
  ],
} as const satisfies Partial<Record<SurfaceOperationId, Review>>;

const registryKinds = ["agents", "skills", "tools", "mcps", "pipelines", "channels", "triggers", "cron", "webhooks"] as const;
const registryReviews = {
  list: ["list", "--repo <repo>"],
  get: ["get", "<id> --repo <repo>"],
  save: ["save", "<id> --repo <repo> --scope <scope> --input <json-file|->"],
  set_enabled: ["enable", "<id> --repo <repo> --scope <scope>"],
  delete: ["delete", "<id> --repo <repo> --scope <scope>"],
  test: ["test", "<id> --repo <repo> --input <json-file|->"],
} as const;

function mapping(operation: SurfaceOperationId, review: Review): ParityMapping {
  const [command, args, ...gaps] = review;
  return {
    operation,
    command: command === "" ? [] : command.split(" "),
    arguments: args === "" ? [] : args.split(" "),
    mcp: `arise_${operation.replace(/^registry_(agents|skills|tools|mcps|pipelines|cron|webhooks|channels|triggers)_/, "registry_")}`,
    mcpSelectors: {},
    alternateCommands: alternateCommands(operation, command),
    gaps: [...gaps],
    ...(operation === "dashboard_login"
      ? { transportException: "Sensitive login delivery requires trusted terminal/private output, not retained JSON" }
      : {}),
  };
}

function alternateCommands(operation: SurfaceOperationId, command: string): string[][] {
  if (operation === "daemon_logs_observe") return [["logs"]];
  if (command.endsWith(" enable")) return [[...command.split(" ").slice(0, -1), "disable"]];
  return [];
}

function registryMappings(): ParityMapping[] {
  return registryKinds.flatMap((kind) =>
    (Object.keys(registryReviews) as (keyof typeof registryReviews)[]).flatMap((operation) => {
      const id = `registry_${kind}_${operation}` as const;
      if (id === "registry_webhooks_test") return [];
      const [command, args] = registryReviews[operation];
      const row = mapping(id, [`registry ${command}`, `${kind} ${args}`]);
      row.mcpSelectors = { kind };
      return [row];
    }),
  );
}

export const agentParityBaseline = [
  ...Object.entries(reviewed).map(([operation, review]) => mapping(operation as keyof typeof reviewed, review)),
  ...registryMappings(),
].sort((left, right) => left.operation.localeCompare(right.operation));

export const agentParityContractVersion = 2;
