import {
  type ApiClient,
  type Data,
  type Fetcher,
  createApiClient,
  createConnectionFetch,
  daemonEnvironment,
  readApiToken,
  resolveDaemonConnection,
  unwrap,
} from "@arise/client";

export type FetchFn = Fetcher;

export interface ApiOptions {
  baseUrl?: string;
  fetchImpl?: Fetcher;
  trustRemote?: boolean;
}

type Route = ApiClient["api"];
export type QuestView = Data<Route["quests"]["$get"]>[number];
export type QuestDetailView = Data<Route["quests"][":id"]["$get"]>;
export type StepView = QuestDetailView["steps"][number];
export type DoctorReport = Data<Route["health"]["doctor"]["$get"]>;
export type ModuleView = Data<Route["integrations"]["$get"]>["items"][number];
export type CronView = Extract<Data<Route["cron"]["$get"]>, { items: unknown }>["items"][number];
export type CronRunView = Data<Route["cron"][":id"]["runs"]["$get"]>["runs"][number];
export type WatchView = Data<Route["watches"]["$get"]>["items"][number];
export type WatchRunView = Data<Route["watches"][":id"]["runs"]["$get"]>["runs"][number];
export type WatcherDefView = Data<Route["watchers"]["$get"]>["items"][number];
export type WatchAddBody = Parameters<Route["watches"]["$post"]>[0]["json"];
export type ScriptTestBody = Parameters<Route["scripts"]["test"]["$post"]>[0]["json"];
export type ScriptTestResult = Data<Route["scripts"]["test"]["$post"]>;
export type RoutePreviewView = Data<Route["routes"]["test"]["$post"]>;
export type RouteTestBody = Parameters<Route["routes"]["test"]["$post"]>[0]["json"];
export type WorktreeView = Data<Route["quests"][":id"]["worktrees"]["$get"]>[number];
export type ValidateReport = Data<Route["registry"]["validate"]["$post"]>;
export type ConfigProblem = ValidateReport["problems"][number];
export type ModelsView = Data<Route["models"]["$get"]>;
export type ProviderView = Data<Route["providers"]["$get"]>[number];
export type OauthView = Data<Route["providers"][":id"]["oauth"]["$post"]>;

export type PackListView = Data<Route["packs"]["$get"]>;
export type PackView = PackListView["packs"][number];
export type InspectionView = Data<Route["packs"]["inspect"]["$post"]>;
export type PackToolReport = Data<Route["packs"]["validate"]["$post"]>;
export type PackTestReport = Data<Route["packs"]["test"]["$post"]>;
export type PackPublishReport = Data<Route["packs"]["publish"]["$post"]>;
export type PackOutdatedReport = Data<Route["packs"]["outdated"]["$get"]>;
export type PackVerifyReport = Data<Route["packs"]["verify"]["$get"]>;

export interface PackScopeArgs {
  scope?: "user" | "project";
  repo?: string;
}

export type WorktreeSwitchResult = { needsConfirm: true; reasons: string[] } | { needsConfirm: false; worktree: string; branch: string };

export class AriseApi {
  ask(input: { quest: string; agent: string; message: string; key: string }) {
    return unwrap(this.api.agents.ask.$post({ json: input }));
  }
  dialogueAnswer(id: string) {
    return unwrap(this.api.agents.ask[":id"].$get({ param: { id } }));
  }
  readonly hc: ApiClient;
  private readonly baseUrl: string;

  get connectionOrigin(): string {
    return this.baseUrl;
  }

  constructor(o: ApiOptions = {}) {
    const connection = resolveDaemonConnection(o, daemonEnvironment());
    this.baseUrl = connection.baseUrl;
    this.hc = createApiClient(this.baseUrl, o.fetchImpl ?? createConnectionFetch(connection, readApiToken));
  }

  async dashboardUrl(): Promise<string> {
    const { path } = await unwrap(this.api.dashboard.login.$post());
    return new URL(path, this.baseUrl).href;
  }

  private get api(): Route {
    return this.hc.api;
  }

  validateConfig(options: { path?: string; repo?: string; scope?: string } = {}) {
    return unwrap(this.api.registry.validate.$post({ json: options }));
  }
  initConfig(options: { path?: string; repo?: string; scope?: string; model?: string } = {}) {
    return unwrap(this.api.registry.init.$post({ json: options }));
  }
  registrySchema(concept: string) {
    return unwrap(this.api.registry.schemas[":concept"].$get({ param: { concept } }));
  }
  worktrees(id: string) {
    return unwrap(this.api.quests[":id"].worktrees.$get({ param: { id } }));
  }
  async switchWorktree(id: string, target: string, confirm: boolean): Promise<WorktreeSwitchResult> {
    const res = await this.api.quests[":id"].worktree.$post({ param: { id }, json: { target, confirm } });
    if (res.status === 409) {
      const body = await res.json();
      return { needsConfirm: true, reasons: "reasons" in body ? body.reasons : [] };
    }
    const ok = await unwrap(res);
    return { needsConfirm: false, worktree: "worktree" in ok ? ok.worktree : "", branch: "branch" in ok ? ok.branch : "" };
  }
  packs(repo?: string) {
    return unwrap(this.api.packs.$get({ query: repo === undefined ? {} : { repo } }));
  }
  inspectPack(source: string, where: PackScopeArgs = {}) {
    return unwrap(this.api.packs.inspect.$post({ json: { source, ...where } }));
  }
  inspectPackUpdate(id: string, where: PackScopeArgs = {}) {
    return unwrap(this.api.packs.update.$post({ json: { id, ...where } }));
  }
  inspectPackRestore(where: PackScopeArgs = {}) {
    return unwrap(this.api.packs.restore.$post({ json: where }));
  }
  installPack(token: string, confirm: string) {
    return unwrap(this.api.packs.install.$post({ json: { token, confirm } }));
  }
  cancelPack(token: string) {
    return unwrap(this.api.packs.cancel.$post({ json: { token } }));
  }
  removePack(id: string, where: PackScopeArgs = {}, force = false) {
    const [owner = "", name = ""] = id.split("/");
    return unwrap(
      this.api.packs[":owner"][":name"].$delete({
        param: { owner, name },
        query: { ...where, ...(force ? { force: "true" as const } : {}) },
      }),
    );
  }
  packSettings(id: string, body: { enabled?: boolean; config?: Record<string, unknown> }, where: PackScopeArgs = {}) {
    const [owner = "", name = ""] = id.split("/");
    return unwrap(this.api.packs[":owner"][":name"].settings.$put({ param: { owner, name }, query: where, json: body }));
  }
  outdatedPacks(where: PackScopeArgs = {}) {
    return unwrap(this.api.packs.outdated.$get({ query: where }));
  }
  verifyPacks(where: PackScopeArgs = {}) {
    return unwrap(this.api.packs.verify.$get({ query: where }));
  }
  searchPacks(query: string, indexes: string[], github = true) {
    return unwrap(
      this.api.packs.search.$get({
        query: { q: query, ...(indexes.length === 0 ? {} : { index: indexes.join(",") }), github: github ? "true" : "false" },
      }),
    );
  }
  validatePack(path: string) {
    return unwrap(this.api.packs.validate.$post({ json: { path } }));
  }
  testPack(path: string) {
    return unwrap(this.api.packs.test.$post({ json: { path } }));
  }
  publishPack(path: string, options: { tag?: string; dryRun?: boolean } = {}) {
    return unwrap(this.api.packs.publish.$post({ json: { path, ...options } }));
  }
  integrations() {
    return unwrap(this.api.integrations.$get({ query: {} }));
  }
  setIntegration(id: string, enabled: boolean) {
    return unwrap(this.api.integrations[":id"].$patch({ param: { id }, query: {}, json: { enabled } }));
  }
  routeTest(body: RouteTestBody) {
    return unwrap(this.api.routes.test.$post({ json: body }));
  }
  testScript(body: ScriptTestBody) {
    return unwrap(this.api.scripts.test.$post({ json: body }));
  }
  cronJobs() {
    return unwrap(this.api.cron.$get({ query: {} }));
  }
  runCron(id: string) {
    return unwrap(this.api.cron[":id"].run.$post({ param: { id } }));
  }
  setCronEnabled(id: string, enabled: boolean) {
    return unwrap(this.api.cron[":id"].$patch({ param: { id }, query: {}, json: { enabled } }));
  }
  cronRuns(id: string, limit = 20) {
    return unwrap(this.api.cron[":id"].runs.$get({ param: { id }, query: { limit: String(limit) } }));
  }
  watcherDefs() {
    return unwrap(this.api.watchers.$get());
  }
  watches(status?: "active" | "stopped" | "expired" | "failed") {
    return unwrap(this.api.watches.$get({ query: status === undefined ? {} : { status } }));
  }
  addWatch(body: WatchAddBody) {
    return unwrap(this.api.watches.$post({ json: body }));
  }
  removeWatch(id: string) {
    return unwrap(this.api.watches[":id"].$delete({ param: { id } }));
  }
  resetWatch(id: string) {
    return unwrap(this.api.watches[":id"].reset.$post({ param: { id } }));
  }
  runWatch(id: string) {
    return unwrap(this.api.watches[":id"].run.$post({ param: { id } }));
  }
  watchRuns(id: string, limit = 20) {
    return unwrap(this.api.watches[":id"].runs.$get({ param: { id }, query: { limit: String(limit) } }));
  }
  models() {
    return unwrap(this.api.models.$get());
  }
  providers() {
    return unwrap(this.api.providers.$get());
  }
  connectKey(id: string, key: string) {
    return unwrap(this.api.providers[":id"].key.$post({ param: { id }, json: { key } }));
  }
  startOauth(id: string, methodId: string) {
    return unwrap(this.api.providers[":id"].oauth.$post({ param: { id }, json: { methodId } }));
  }
  oauthStatus(id: string, attempt: string) {
    return unwrap(this.api.providers[":id"].oauth[":attempt"].$get({ param: { id, attempt } }));
  }
  completeOauth(id: string, attempt: string, code?: string) {
    return unwrap(
      this.api.providers[":id"].oauth[":attempt"].complete.$post({ param: { id, attempt }, json: code === undefined ? {} : { code } }),
    );
  }
  health() {
    return unwrap(this.api.health.$get());
  }
  repos() {
    return unwrap(this.api.repos.$get());
  }
  questIdentity(prefix: string) {
    return unwrap(this.api["quest-identities"][":prefix"].$get({ param: { prefix } }));
  }
  addRepo(path: string) {
    return unwrap(this.api.repos.$post({ json: { path } }));
  }
  quests() {
    return unwrap(this.api.quests.$get());
  }
  quest(id: string) {
    return unwrap(this.api.quests[":id"].$get({ param: { id } }));
  }
  start(
    repo: string | undefined,
    prompt: string,
    opts: { pipeline?: string; facts?: Record<string, unknown>; labels?: Record<string, string>; source?: string } = {},
  ) {
    return unwrap(
      this.api.requests.$post({
        json: {
          text: prompt,
          source: opts.source ?? "cli",
          ...(repo === undefined ? {} : { repo }),
          ...(opts.pipeline === undefined ? {} : { pipeline: opts.pipeline }),
          ...(opts.facts === undefined ? {} : { facts: opts.facts }),
          ...(opts.labels === undefined ? {} : { labels: opts.labels }),
        },
      }),
    );
  }
  activity(id: string) {
    return unwrap(this.api.quests[":id"].activity.$get({ param: { id }, query: {} }));
  }
  approve(id: string) {
    return this.decide(id, "approve");
  }
  answer(id: string, text: string) {
    return this.decide(id, "answer", text);
  }
  feedback(id: string, text: string) {
    return this.message(id, text);
  }
  steer(id: string, text: string) {
    return this.message(id, text);
  }
  decide(id: string, choice: string, note?: string) {
    return unwrap(this.api.quests[":id"].decide.$post({ param: { id }, json: { choice, ...(note === undefined ? {} : { note }) } }));
  }
  message(id: string, text: string) {
    return unwrap(this.api.quests[":id"].message.$post({ param: { id }, json: { text } }));
  }
  reject(id: string) {
    return this.stopQuest(id, "rejected by human");
  }
  stopQuest(id: string, reason?: string) {
    return unwrap(this.api.quests[":id"].stop.$post({ param: { id }, json: reason === undefined ? {} : { reason } }));
  }
  retry(id: string, fromStart = false) {
    return this.restart(id, fromStart);
  }
  restart(id: string, fromStart = false) {
    return unwrap(this.api.quests[":id"].restart.$post({ param: { id }, json: fromStart ? { fromStart: true } : {} }));
  }
  retryStep(id: string, step: string) {
    return unwrap(this.api.quests[":id"].steps[":step"].retry.$post({ param: { id, step } }));
  }
  skipStep(id: string, step: string, reason: string) {
    return unwrap(this.api.quests[":id"].steps[":step"].skip.$post({ param: { id, step }, json: { reason } }));
  }
  gotoStep(id: string, step: string, text?: string) {
    return unwrap(this.api.quests[":id"].steps[":step"].goto.$post({ param: { id, step }, json: text === undefined ? {} : { text } }));
  }
  editFacts(id: string, facts: Record<string, unknown>, replace: boolean) {
    return unwrap(this.api.quests[":id"].facts.$put({ param: { id }, json: { facts, replace } }));
  }
  interrupt(id: string, reason?: string) {
    return unwrap(this.api.quests[":id"].interrupt.$post({ param: { id }, json: reason === undefined ? {} : { reason } }));
  }
  pause(id: string, reason?: string) {
    return unwrap(this.api.quests[":id"].pause.$post({ param: { id }, json: reason === undefined ? {} : { reason } }));
  }
  unpause(id: string) {
    return unwrap(this.api.quests[":id"].unpause.$post({ param: { id } }));
  }
  doctor() {
    return unwrap(this.api.health.doctor.$get({ query: {} }));
  }
  stopAll() {
    return unwrap(this.api.stop.$post());
  }
  resume() {
    return unwrap(this.api.resume.$post());
  }
}
