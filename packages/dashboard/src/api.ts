import { type ApiClient, ApiError, type Data, createApiClient, unwrap } from "@arise/client";
import type { ChatUpload } from "./chat-files";

type R = ApiClient["api"];

export type Quest = Data<R["quests"]["$get"]>[number];
export type QuestDetail = Data<R["quests"][":id"]["$get"]>;
export type Repo = Data<R["repos"]["$get"]>[number];
export type Lane = Quest["lane"];
export type PlanView = NonNullable<Quest["plan"]>;
export type PlanQuestion = PlanView["questions"][number];
export type QuestStep = QuestDetail["steps"][number];
export type TimelineTransition = Data<R["quests"][":id"]["timeline"]["$get"]>["transitions"][number];
export type StepStatus = QuestStep["status"];
export type QuestPause = NonNullable<Quest["pause"]>;
export type TranscriptSession = Data<R["quests"][":id"]["transcript"]["$get"]>["sessions"][number];
export type TranscriptEntry = TranscriptSession["entries"][number];
export type ChatSession = Data<R["chats"][":id"]["$get"]>["chat"];
export type ChatMessage = Data<R["chats"][":id"]["$get"]>["messages"][number];
export type RuntimeForm = Data<R["quests"][":id"]["sessions"][":session"]["forms"]["$get"]>["forms"][number];
export type Provider = Data<R["providers"]["$get"]>[number];
export type Model = Data<R["models"]["$get"]>["available"][number];
export type ModelPricesView = Data<R["model-prices"]["$get"]>;
export type ProviderProfile = Data<R["provider-profiles"]["$get"]>[number];
export type ProviderConnect = Parameters<R["providers"][":id"]["connect"]["$post"]>[0]["json"];
export type ConnectionAttempt = NonNullable<Data<R["providers"][":id"]["connect"]["$post"]>["attempt"]>;

export type RegistryKind = "agents" | "skills" | "tools" | "mcps" | "pipelines" | "cron" | "webhooks" | "channels" | "triggers";
export type ScopeName = "user" | "project";
export type Source = "builtin" | "user" | "project";

export interface Scope {
  scope: ScopeName;
  repo: string | null;
}

export type RegistryListView = Data<R["agents"]["$get"]>;
export type EntryView = RegistryListView["items"][number];
export type EntryDetail = Data<R["agents"][":id"]["$get"]>;
export type SaveBody = Parameters<R["agents"][":id"]["$put"]>[0]["json"];
export type GuardrailsView = Data<R["guardrails"]["$get"]>;
export type GuardrailItem = GuardrailsView["items"][number];
export type CompiledTriggersView = Data<R["compiled-triggers"]["$get"]>;
export type CompiledTrigger = CompiledTriggersView["items"][number];
export type ChannelTarget = Data<R["channel-targets"]["$get"]>["items"][number];
export type CronView = Data<R["cron"]["$get"]>["items"][number];
export type CronRun = Data<R["cron"][":id"]["runs"]["$get"]>["runs"][number];
export type WatcherDefView = Data<R["watchers"]["$get"]>["items"][number];
export type WatchInstanceView = Data<R["watches"]["$get"]>["items"][number];
export type WatchRun = Data<R["watches"][":id"]["runs"]["$get"]>["runs"][number];
export type WatchHealth = WatchInstanceView["health"];
export type WatchAddInput = Omit<Parameters<R["watches"]["$post"]>[0]["json"], "origin">;
export type WebhookView = Data<R["webhooks"]["$get"]>["items"][number];
export type DeliveryView = Data<R["webhooks"][":id"]["deliveries"]["$get"]>["deliveries"][number];
export type ModuleView = Data<R["integrations"]["$get"]>["items"][number];
export type ConfigView = Data<R["config"]["$get"]>;

export type PacksView = Data<R["packs"]["$get"]>;
export type PackView = PacksView["packs"][number];
export type InspectionView = Data<R["packs"]["inspect"]["$post"]>;
export type PlannedPackView = InspectionView["packs"][number];
export type LogsView = Data<R["logs"]["$get"]>;
export type LogEntry = Omit<LogsView["entries"][number], "fields"> & { fields: Record<string, unknown>; id?: string };
export type LogLevel = LogEntry["level"];
export type AnalyticsView = Data<R["analytics"]["$get"]>;
export type AnalyticsRow = AnalyticsView["rows"][number];
export type GroupBy = AnalyticsView["groupBy"];
export type SessionView = Data<R["sessions"]["$get"]>[number];
export type DoctorReport = Data<R["health"]["doctor"]["$get"]>;
export type CheckStatus = DoctorReport["status"];
export type AgentTest = Data<R["agents"][":id"]["test"]["$post"]>;
export type RoutesView = Data<R["routes"]["$get"]>;
export type RouteEntry = RoutesView["routes"][number];
export type RoutePreview = Data<R["routes"]["test"]["$post"]>;
export type RouteTestInput = Parameters<R["routes"]["test"]["$post"]>[0]["json"];
export type QuestRoute = NonNullable<QuestDetail["route"]>;
export type PipelineTest = Data<R["pipelines"][":id"]["test"]["$post"]>;

export function prOf(q: Pick<Quest, "facts">): { number: number; url: string } | null {
  const number = q.facts["pr.number"];
  const url = q.facts["pr.url"];
  return typeof number === "number" && typeof url === "string" ? { number, url } : null;
}

export function problemsOf(err: unknown): string[] {
  if (err instanceof ApiError) return err.problems.length > 0 ? err.problems : [err.message];
  return [err instanceof Error ? err.message : "unknown error"];
}

export class ConfigConflict extends Error {
  constructor(readonly currentRevision: string) {
    super("Config YAML changed on disk");
  }
}

async function saveConfigYaml(scope: Scope, raw: string, expectedRevision: string) {
  const response = await http().api.config.$put({ query: scopeQuery(scope), json: { raw, expectedRevision } });
  if (response.status !== 409) return unwrap(response);

  let body: unknown;
  try {
    body = await response.clone().json();
  } catch {
    return unwrap(response);
  }
  if (
    typeof body === "object" &&
    body !== null &&
    "code" in body &&
    body.code === "config_conflict" &&
    "currentRevision" in body &&
    typeof body.currentRevision === "string"
  ) {
    throw new ConfigConflict(body.currentRevision);
  }
  return unwrap(response);
}

export function scopeQuery(scope: Scope): { scope: ScopeName; repo?: string } {
  const project = scope.scope === "project" && scope.repo !== null;
  return { scope: project ? "project" : "user", ...(scope.repo === null ? {} : { repo: scope.repo }) };
}

export function repoQuery(repo: string | null): { repo?: string } {
  return repo === null ? {} : { repo };
}

let client: ApiClient | undefined;

export function http(): ApiClient {
  client ??= createApiClient(typeof location === "undefined" ? "http://localhost" : location.origin);
  return client;
}

export function setHttpClient(next: ApiClient): void {
  client = next;
}

const kindRoute = (kind: RegistryKind): R[RegistryKind] => http().api[kind];

export const api = {
  version: () => unwrap(http().api.version.$get()),
  activity: (id: string) => unwrap(http().api.quests[":id"].activity.$get({ param: { id }, query: {} })),
  transcript: (id: string) => unwrap(http().api.quests[":id"].transcript.$get({ param: { id } })),
  replyForm: (id: string, session: string, form: string, answer: Record<string, unknown>) =>
    unwrap(
      http().api.quests[":id"].sessions[":session"].forms[":form"].reply.$post({
        param: { id, session, form },
        json: { answer },
      }),
    ),
  models: () => unwrap(http().api.models.$get()),
  modelPrices: () => unwrap(http().api["model-prices"].$get()),
  providers: () => unwrap(http().api.providers.$get()),
  profiles: () => unwrap(http().api["provider-profiles"].$get()),
  profileSettings: () => unwrap(http().api["provider-profiles"].settings.$get()),
  setProfileSettings: (autoSwitch: boolean) => unwrap(http().api["provider-profiles"].settings.$put({ json: { autoSwitch } })),
  activateProfile: (id: string, profile: string) => unwrap(http().api.providers[":id"].profiles[":profile"].activate.$post({ param: { id, profile } })),
  renameProfile: (id: string, profile: string, label: string) => unwrap(http().api.providers[":id"].profiles[":profile"].$patch({ param: { id, profile }, json: { label } })),
  deleteProfile: (id: string, profile: string) => unwrap(http().api.providers[":id"].profiles[":profile"].$delete({ param: { id, profile } })),
  connectProvider: (id: string, input: ProviderConnect) =>
    unwrap(http().api.providers[":id"].connect.$post({ param: { id }, json: input })),
  connectionStatus: (id: string, attempt: ConnectionAttempt) =>
    unwrap(http().api.providers[":id"].connection[":kind"][":attempt"].$get({ param: { id, kind: attempt.kind, attempt: attempt.attemptId } })),
  cancelConnection: (id: string, attempt: ConnectionAttempt) =>
    unwrap(http().api.providers[":id"].connection[":kind"][":attempt"].$delete({ param: { id, kind: attempt.kind, attempt: attempt.attemptId } })),
  connectKey: (id: string, key: string) => unwrap(http().api.providers[":id"].key.$post({ param: { id }, json: { key } })),
  startOauth: (id: string, methodId: string) => unwrap(http().api.providers[":id"].oauth.$post({ param: { id }, json: { methodId } })),
  oauthStatus: (id: string, attempt: string) => unwrap(http().api.providers[":id"].oauth[":attempt"].$get({ param: { id, attempt } })),
  completeOauth: (id: string, attempt: string, code: string) =>
    unwrap(http().api.providers[":id"].oauth[":attempt"].complete.$post({ param: { id, attempt }, json: { code } })),
  quests: () => unwrap(http().api.quests.$get()),
  quest: (id: string) => unwrap(http().api.quests[":id"].$get({ param: { id } })),
  repos: () => unwrap(http().api.repos.$get()),
  health: () => unwrap(http().api.status.$get()),
  start: (
    repo: string | undefined,
    prompt: string,
    opts: { pipeline?: string; facts?: Record<string, unknown>; labels?: Record<string, string> } = {},
  ) => unwrap(http().api.requests.$post({ json: { ...(repo === undefined ? {} : { repo }), text: prompt, source: "http", ...opts } })),
  routes: (repo: string | null) => unwrap(http().api.routes.$get({ query: repoQuery(repo) })),
  testRoute: (body: RouteTestInput) => unwrap(http().api.routes.test.$post({ json: body })),
  answer: (id: string, text: string) =>
    unwrap(http().api.quests[":id"].decide.$post({ param: { id }, json: { choice: "answer", note: text } })),
  feedback: (id: string, text: string) => unwrap(http().api.quests[":id"].message.$post({ param: { id }, json: { text } })),
  approve: (id: string) => unwrap(http().api.quests[":id"].decide.$post({ param: { id }, json: { choice: "approve" } })),
  reject: (id: string) => unwrap(http().api.quests[":id"].stop.$post({ param: { id }, json: { reason: "rejected by human" } })),
  stop: (id: string) => unwrap(http().api.quests[":id"].stop.$post({ param: { id }, json: {} })),
  chats: (quest?: string) => unwrap(http().api.chats.$get({ query: quest === undefined ? {} : { quest } })),
  chat: (id: string, page: { before?: number; limit?: number } = {}) => unwrap(http().api.chats[":id"].$get({
    param: { id },
    query: {
      ...(page.before === undefined ? {} : { before: String(page.before) }),
      ...(page.limit === undefined ? {} : { limit: String(page.limit) }),
    },
  })),
  createChat: (agent: string, text: string, quest?: string, files: ChatUpload[] = []) =>
    unwrap(http().api.chats.$post({ json: { agent, text, ...(quest === undefined ? {} : { quest }), ...(files.length === 0 ? {} : { files }) } })),
  sendChat: (id: string, text: string, files: ChatUpload[] = []) =>
    unwrap(http().api.chats[":id"].messages.$post({ param: { id }, json: { text, ...(files.length === 0 ? {} : { files }) } })),
  interruptChat: (id: string) => unwrap(http().api.chats[":id"].interrupt.$post({ param: { id } })),
  stopChat: (id: string) => unwrap(http().api.chats[":id"].stop.$post({ param: { id } })),
  markChat: (id: string, marks: { pinned?: boolean; done?: boolean }) =>
    unwrap(http().api.chats[":id"].$patch({ param: { id }, json: marks })),
  deleteChat: (id: string) => unwrap(http().api.chats[":id"].$delete({ param: { id } })),
  retry: (id: string) => unwrap(http().api.quests[":id"].restart.$post({ param: { id }, json: {} })),
  act: (id: string, action: "approve" | "reject" | "stop" | "retry") => {
    switch (action) {
      case "approve":
        return api.approve(id);
      case "reject":
        return api.reject(id);
      case "stop":
        return api.stop(id);
      case "retry":
        return api.retry(id);
    }
  },
  resumeQuest: (id: string, text: string) => unwrap(http().api.quests[":id"].message.$post({ param: { id }, json: { text } })),
  restartQuest: (id: string) => unwrap(http().api.quests[":id"].restart.$post({ param: { id }, json: { fromStart: true } })),
  pause: (id: string) => unwrap(http().api.quests[":id"].pause.$post({ param: { id }, json: {} })),
  unpause: (id: string) => unwrap(http().api.quests[":id"].unpause.$post({ param: { id } })),
  interrupt: (id: string) => unwrap(http().api.quests[":id"].interrupt.$post({ param: { id }, json: {} })),
  timeline: (id: string) => unwrap(http().api.quests[":id"].timeline.$get({ param: { id } })),
  retryStep: (id: string, step: string) => unwrap(http().api.quests[":id"].steps[":step"].retry.$post({ param: { id, step } })),
  stepOutput: (id: string, step: string) => unwrap(http().api.quests[":id"].steps[":step"].output.$get({ param: { id, step } })),
  skipStep: (id: string, step: string, reason: string) =>
    unwrap(http().api.quests[":id"].steps[":step"].skip.$post({ param: { id, step }, json: { reason } })),
  gotoStep: (id: string, step: string, text: string) =>
    unwrap(http().api.quests[":id"].steps[":step"].goto.$post({ param: { id, step }, json: { text } })),
  editFacts: (id: string, facts: Record<string, unknown>) =>
    unwrap(http().api.quests[":id"].facts.$put({ param: { id }, json: { facts, replace: false } })),
  doctor: () => unwrap(http().api.health.doctor.$get({ query: {} })),
  steer: (id: string, text: string) => unwrap(http().api.quests[":id"].message.$post({ param: { id }, json: { text } })),
  stopAll: () => unwrap(http().api.stop.$post()),
  restartServer: () => unwrap(http().api.restart.$post()),
  resume: () => unwrap(http().api.resume.$post()),
  guardrails: (repo: string | null) => unwrap(http().api.guardrails.$get({ query: repoQuery(repo) })),
  guardrail: (id: string, repo: string | null) => unwrap(http().api.guardrails[":id"].$get({ param: { id }, query: repoQuery(repo) })),
  saveGuardrail: (id: string, scope: Scope, raw: string) =>
    unwrap(http().api.guardrails[":id"].$put({ param: { id }, query: scopeQuery(scope), json: { raw } })),
  toggleGuardrail: (id: string, scope: Scope, enabled: boolean) =>
    unwrap(http().api.guardrails[":id"].$patch({ param: { id }, query: scopeQuery(scope), json: { enabled } })),
  deleteGuardrail: (id: string, scope: Scope) =>
    unwrap(http().api.guardrails[":id"].$delete({ param: { id }, query: scopeQuery(scope) })),
  testGuardrail: (id: string, repo: string | null, body: { point: string; input: Record<string, unknown>; labels: Record<string, string> }) =>
    unwrap(http().api.guardrails[":id"].test.$post({ param: { id }, query: repoQuery(repo), json: body })),
  compiledTriggers: () => unwrap(http().api["compiled-triggers"].$get()),
  registryList: (kind: RegistryKind, repo: string | null) => {
    const query = repoQuery(repo);
    if (kind === "cron") return unwrap(http().api.registry.entries.cron.$get({ query }));
    if (kind === "webhooks") return unwrap(http().api.registry.entries.webhooks.$get({ query }));
    return unwrap(http().api[kind].$get({ query }));
  },
  registryGet: (kind: RegistryKind, id: string, repo: string | null) =>
    unwrap(kindRoute(kind)[":id"].$get({ param: { id }, query: repoQuery(repo) })),
  registrySave: (kind: RegistryKind, id: string, scope: Scope, body: SaveBody) =>
    unwrap(kindRoute(kind)[":id"].$put({ param: { id }, query: scopeQuery(scope), json: body })),
  registryToggle: (kind: RegistryKind, id: string, scope: Scope, enabled: boolean) =>
    unwrap(kindRoute(kind)[":id"].$patch({ param: { id }, query: scopeQuery(scope), json: { enabled } })),
  registryDelete: (kind: RegistryKind, id: string, scope: Scope) =>
    unwrap(kindRoute(kind)[":id"].$delete({ param: { id }, query: scopeQuery(scope) })),
  testSkill: (id: string, repo: string | null) =>
    unwrap(http().api.skills[":id"].test.$post({ param: { id }, query: repoQuery(repo), json: {} })),
  testAgent: (id: string, repo: string | null, prompt: string) =>
    unwrap(http().api.agents[":id"].test.$post({ param: { id }, query: repoQuery(repo), json: { prompt } })),
  testTool: (id: string, repo: string | null, args: Record<string, string>) =>
    unwrap(http().api.tools[":id"].test.$post({ param: { id }, query: repoQuery(repo), json: { args } })),
  testMcp: (id: string, repo: string | null) =>
    unwrap(http().api.mcps[":id"].test.$post({ param: { id }, query: repoQuery(repo), json: {} })),
  testPipeline: (id: string, repo: string | null) =>
    unwrap(http().api.pipelines[":id"].test.$post({ param: { id }, query: repoQuery(repo), json: {} })),
  testCron: (id: string, repo: string | null) =>
    unwrap(http().api.cron[":id"].test.$post({ param: { id }, query: repoQuery(repo), json: {} })),
  validateWebhook: (id: string, repo: string | null) =>
    unwrap(http().api.webhooks[":id"].validate.$post({ param: { id }, query: repoQuery(repo) })),
  testChannel: (id: string, repo: string | null, send: boolean) =>
    unwrap(http().api.channels[":id"].test.$post({ param: { id }, query: repoQuery(repo), json: { send } })),
  runPipeline: (id: string, repo: string, prompt: string, facts?: Record<string, unknown>) =>
    unwrap(http().api.pipelines[":id"].run.$post({ param: { id }, json: { repo, prompt, ...(facts === undefined ? {} : { facts }) } })),
  cron: () => unwrap(http().api.cron.$get()),
  runCron: (id: string) => unwrap(http().api.cron[":id"].run.$post({ param: { id } })),
  cronRuns: (id: string) => unwrap(http().api.cron[":id"].runs.$get({ param: { id }, query: { limit: "20" } })),
  watcherDefs: () => unwrap(http().api.watchers.$get()),
  watches: () => unwrap(http().api.watches.$get({ query: {} })),
  addWatch: (body: WatchAddInput) => unwrap(http().api.watches.$post({ json: { ...body, origin: "user" } })),
  removeWatch: (id: string) => unwrap(http().api.watches[":id"].$delete({ param: { id } })),
  runWatch: (id: string) => unwrap(http().api.watches[":id"].run.$post({ param: { id } })),
  resetWatch: (id: string) => unwrap(http().api.watches[":id"].reset.$post({ param: { id } })),
  resumeWatch: (id: string) => unwrap(http().api.watches[":id"].resume.$post({ param: { id }, json: {} })),
  watchRuns: (id: string) => unwrap(http().api.watches[":id"].runs.$get({ param: { id }, query: { limit: "20" } })),
  webhooks: () => unwrap(http().api.webhooks.$get()),
  deliveries: (id: string) => unwrap(http().api.webhooks[":id"].deliveries.$get({ param: { id }, query: { limit: "20" } })),
  testWebhook: (id: string, payload: unknown) => unwrap(http().api.webhooks[":id"].test.$post({ param: { id }, json: { payload } })),
  channelTargets: () => unwrap(http().api["channel-targets"].$get()),
  channelResults: () => unwrap(http().api["channel-results"].$get()),
  integrations: (repo: string | null) => unwrap(http().api.integrations.$get({ query: repoQuery(repo) })),
  setIntegrationEnabled: (id: string, scope: Scope, enabled: boolean) =>
    unwrap(http().api.integrations[":id"].$patch({ param: { id }, query: scopeQuery(scope), json: { enabled } })),
  saveIntegrationConfig: (id: string, scope: Scope, value: unknown) =>
    unwrap(http().api.integrations[":id"].config.$put({ param: { id }, query: scopeQuery(scope), json: { value } })),
  packs: (repo: string | null) => unwrap(http().api.packs.$get({ query: repoQuery(repo) })),
  inspectPack: (source: string, scope: Scope) => unwrap(http().api.packs.inspect.$post({ json: { source, ...scopeQuery(scope) } })),
  inspectPackUpdate: (id: string, scope: Scope) => unwrap(http().api.packs.update.$post({ json: { id, ...scopeQuery(scope) } })),
  installPack: (token: string) => unwrap(http().api.packs.install.$post({ json: { token, confirm: token } })),
  cancelPack: (token: string) => unwrap(http().api.packs.cancel.$post({ json: { token } })),
  removePack: (id: string, scope: Scope) => {
    const [owner = "", name = ""] = id.split("/");
    return unwrap(http().api.packs[":owner"][":name"].$delete({ param: { owner, name }, query: scopeQuery(scope) }));
  },
  savePackSettings: (id: string, scope: Scope, body: { enabled?: boolean; config?: Record<string, unknown> }) => {
    const [owner = "", name = ""] = id.split("/");
    return unwrap(http().api.packs[":owner"][":name"].settings.$put({ param: { owner, name }, query: scopeQuery(scope), json: body }));
  },
  verifyPacks: (scope: Scope) => unwrap(http().api.packs.verify.$get({ query: scopeQuery(scope) })),
  outdatedPacks: (scope: Scope) => unwrap(http().api.packs.outdated.$get({ query: scopeQuery(scope) })),
  configSchema: () => unwrap(http().api.config.schema.$get()),
  registrySchemas: () => unwrap(http().api.registry.schemas.$get()),
  registrySchema: (concept: string) => unwrap(http().api.registry.schemas[":concept"].$get({ param: { concept } })),
  validateRegistry: (body: { path?: string; scope?: string; repo?: string }) => unwrap(http().api.registry.validate.$post({ json: body })),
  config: (scope: Scope) => unwrap(http().api.config.$get({ query: scopeQuery(scope) })),
  saveConfig: (scope: Scope, value: unknown) => unwrap(http().api.config.$put({ query: scopeQuery(scope), json: { value } })),
  saveConfigYaml,
  keys: () => unwrap(http().api.keys.$get()),
  setKey: (name: string, value: string) => unwrap(http().api.keys[":name"].$put({ param: { name }, json: { value } })),
  deleteKey: (name: string) => unwrap(http().api.keys[":name"].$delete({ param: { name } })),
  logs: (level: LogLevel, tail: number, replay = false) =>
    unwrap(http().api.logs.$get({ query: { level, tail: String(tail), ...(replay ? { replay: "1" } : {}) } })),
  analytics: (groupBy: GroupBy, days: number, repo: string | null) =>
    unwrap(
      http().api.analytics.$get({
        query: { groupBy, from: String(Date.now() - days * 86400000), to: String(Date.now()), ...repoQuery(repo) },
      }),
    ),
  sessions: (q: string, repo: string | null, signal?: AbortSignal) =>
    unwrap(http().api.sessions.$get({ query: { limit: "300", ...(q.trim() === "" ? {} : { q: q.trim() }), ...repoQuery(repo) } }, { init: { signal } })),
};
