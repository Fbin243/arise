import { join } from "node:path";
import {
  RejectedSchema,
  RequestSchema,
  type RequestPayload,
  type RouteDecision,
  type RouteResult,
  RoutedSchema,
  METRICS,
  type RouteScripts,
  resolveRoute,
  type RouteTable,
  routeTable,
  runScript,
} from "@arise/core";
import type { BusEvent } from "@arise/sdk/plugin";
import type { ConfigRuntime, QuestRuntime, RepoRuntime } from "./config-runtime.js";
import type { Kernel } from "./kernel.js";
import { finishStart, prepareStart, questExtras } from "./quest-create.js";
import type { AutomationService } from "./automation-service.js";
import { HttpError } from "./registry-store.js";

export interface RequestInput {
  text: string;
  source: string;
  channel?: string | undefined;
  repo?: string | undefined;
  labels?: Record<string, string> | undefined;
  actor?: string | undefined;
  pipeline?: string | undefined;
  mode?: "interactive" | "autonomous" | undefined;
  facts?: Record<string, unknown> | undefined;
  body?: unknown;
  headers?: Record<string, string> | undefined;
  query?: Record<string, string> | undefined;
  key?: string | undefined;
  parent?: string | undefined;
  link?: string | undefined;
}

export type RequestOutcome =
  | { ok: true; id: string; pipeline: string; route: Pick<RouteDecision, "by" | "rule">; duplicate: boolean }
  | { ok: false; error: string; suggestions: string[]; problems: string[] };

export type RoutePreview =
  | {
      ok: true;
      pipeline: string;
      route: Pick<RouteDecision, "by" | "rule">;
      with: Record<string, unknown>;
      reason: string;
      router: { pipelines: string[] } | null;
      problems: string[];
    }
  | { ok: false; rejected: string; suggestions: string[]; problems: string[]; action: "reject" | "reply"; deliver: string[] };

export interface RoutesView {
  routes: RouteTable["routes"];
  channels: { id: string; pipeline: string }[];
  pipelines: string[];
}

export type RequestReply = (targets: string[], text: string) => Promise<string[]>;

function payloadOf(input: RequestInput): unknown {
  const { key: _key, parent: _parent, link: _link, ...rest } = input;
  return Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
}

interface Received {
  event: BusEvent;
  payload: RequestPayload;
  input: RequestInput;
}

function reasonOf(route: Pick<RouteDecision, "by" | "rule">): string {
  switch (route.by) {
    case "explicit":
      return `request named pipeline "${route.rule}"`;
    case "channel":
      return `channel "${route.rule}" routes to a fixed pipeline`;
    case "static":
      return `route ${route.rule} matched`;
    case "script":
      return `route script ${route.rule} selected the pipeline`;
    case "llm":
      return "the router chose the pipeline";
  }
}

function emitOptions(received: Received, withId = true): { id?: string; key?: string; source: string } {
  const { event, input } = received;
  return { ...(withId ? { id: event.id } : {}), source: event.source, ...(input.key === undefined ? {} : { key: input.key }) };
}

function described(error: string, suggestions: string[]): string {
  return suggestions.length === 0 ? error : `${error}; pipelines: ${suggestions.join(", ")}`;
}

export class RequestService {
  constructor(
    private readonly kernel: Kernel,
    private readonly config: ConfigRuntime,
    private readonly reply: RequestReply,
    private readonly automation: AutomationService,
  ) {}

  submit(input: RequestInput): Promise<RequestOutcome> {
    if (this.automation.blocked) return Promise.reject(new Error("requests are blocked during maintenance"));
    return this.automation.track(this.submitNow(input));
  }

  private async submitNow(input: RequestInput): Promise<RequestOutcome> {
    const known = input.key === undefined ? undefined : this.known(input.key);
    if (known !== undefined) return known;
    const { received, repo, result } = await this.resolve(input);
    return result.ok ? await this.accept(received, result, repo) : await this.reject(received, result);
  }

  preview(input: RequestInput): Promise<RoutePreview> {
    if (this.automation.blocked) return Promise.reject(new Error("requests are blocked during maintenance"));
    return this.automation.track(this.previewNow(input));
  }

  private async previewNow(input: RequestInput): Promise<RoutePreview> {
    const { runtime, result } = await this.resolve(input);
    if (!result.ok) {
      const { error, suggestions, errors, action, deliver } = result;
      return { ok: false, rejected: described(error, suggestions), suggestions, problems: errors, action, deliver };
    }
    const steps = runtime.pipeline.registries.pipelines.get(result.pipeline)?.value.steps ?? [];
    const allowed = result.with["pipelines"];
    const viaRouter = steps.some((step) => step.uses === "router.route") && Array.isArray(allowed);
    return {
      ok: true,
      pipeline: result.pipeline,
      route: { by: result.route.by, rule: result.route.rule },
      with: result.with,
      reason: reasonOf(result.route),
      router: viaRouter ? { pipelines: allowed.filter((name): name is string => typeof name === "string") } : null,
      problems: result.errors,
    };
  }

  routes(repoRef?: string): RoutesView {
    const runtime = repoRef === undefined || repoRef === "" ? this.config.base : (this.config.repoByRef(repoRef) ?? this.config.base);
    const table = routeTable(runtime.config, runtime.pipeline.registries);
    return {
      routes: table.routes,
      channels: [...table.channels].map(([id, pipeline]) => ({ id, pipeline })),
      pipelines: table.choices,
    };
  }

  private async resolve(input: RequestInput) {
    const parsed = RequestSchema.safeParse(payloadOf(input));
    if (!parsed.success) throw new Error(`invalid request: ${parsed.error.message}`);
    const ref = input.repo;
    const repo = ref ? this.config.findRepoByRef(ref) : undefined;
    if (ref && repo === undefined) throw new HttpError(404, `unknown repo ${ref}`);
    const runtime = repo ?? this.config.base;
    const received = {
      event: {
        id: this.kernel.store.id(),
        name: "request.received",
        key: input.key ?? null,
        payload: parsed.data,
        source: `ingress:${parsed.data.source}`,
        createdAt: Date.now(),
      },
      payload: parsed.data,
      input,
    };
    const result = await resolveRoute(
      received.event,
      routeTable(runtime.config, runtime.pipeline.registries),
      this.scripts(runtime, repo?.path),
    );
    return { received, repo, runtime, result };
  }

  private count(route: string, tier: string, outcome: "routed" | "rejected"): void {
    this.kernel.telemetry.metrics.count(METRICS.routes, { route, tier, outcome });
  }

  private async reject(received: Received, result: Extract<RouteResult, { ok: false }>): Promise<RequestOutcome> {
    const { event, payload, input } = received;
    const { store, bus } = this.kernel;
    const error = described(result.error, result.suggestions);
    const rejection = { error, suggestions: result.suggestions, problems: result.errors };
    const outcome = { ok: false as const, ...rejection };
    const fresh = store.withTx(() => {
      if (bus.emit("request.received", { ...payload }, emitOptions(received)) === undefined) return false;
      bus.emit("request.rejected", { request: event.id, ...rejection }, emitOptions(received, false));
      return true;
    });
    if (!fresh) return this.known(input.key ?? "") ?? outcome;
    this.count("none", "none", "rejected");
    if (result.action === "reply" && result.deliver.length > 0) await this.reply(result.deliver, error);
    return outcome;
  }

  private async accept(
    received: Received,
    result: Extract<RouteResult, { ok: true }>,
    repo: RepoRuntime | undefined,
  ): Promise<RequestOutcome> {
    const { event, payload, input } = received;
    const { store, bus, life } = this.kernel;
    const target = repo ?? this.config.resolveRepo(undefined, result.pipeline);
    const prepared = prepareStart(this.config, target?.id ?? null, result.pipeline);
    const created = store.withTx(() => {
      if (bus.emit("request.received", { ...payload }, emitOptions(received)) === undefined) return null;
      const questId = life.createQuest(
        prepared.repo?.id ?? null,
        result.prompt,
        prepared.pipeline,
        questExtras({
          facts: result.facts,
          labels: payload.labels ?? {},
          ...(input.parent === undefined ? {} : { parent: input.parent }),
          ...(input.link === undefined ? {} : { link: input.link }),
        }),
      );
      bus.emit("quest.routed", { questId, pipeline: prepared.pipeline, route: result.route }, emitOptions(received, false));
      return questId;
    });
    if (created === null) {
      const prior = this.known(input.key ?? "");
      if (prior === undefined) throw new Error(`request ${event.id} was recorded without a routing decision`);
      return prior;
    }
    this.count(result.route.rule, result.route.by, "routed");
    await finishStart(this.kernel, prepared, created, result.prompt);
    return {
      ok: true,
      id: created,
      pipeline: prepared.pipeline,
      route: { by: result.route.by, rule: result.route.rule },
      duplicate: false,
    };
  }

  async start(input: RequestInput): Promise<string> {
    const outcome = await this.submit(input);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.id;
  }

  private known(key: string): RequestOutcome | undefined {
    const { events } = this.kernel.store;
    const routed = events.byKey("quest.routed", key);
    if (routed !== undefined) {
      const parsed = RoutedSchema.safeParse(routed.payload);
      if (parsed.success)
        return {
          ok: true,
          id: parsed.data.questId,
          pipeline: parsed.data.pipeline,
          route: { by: parsed.data.route.by, rule: parsed.data.route.rule },
          duplicate: true,
        };
    }
    const rejected = events.byKey("request.rejected", key);
    if (rejected === undefined) return undefined;
    const parsed = RejectedSchema.safeParse(rejected.payload);
    if (!parsed.success) return undefined;
    const { error, suggestions, problems } = parsed.data;
    return { ok: false, error, suggestions, problems };
  }

  private scripts(runtime: QuestRuntime, repoPath: string | undefined): RouteScripts {
    const { options } = this.kernel;
    const home = options.home ?? null;
    const dirs = [
      ...(repoPath === undefined ? [] : [join(repoPath, ".arise", "scripts")]),
      ...(home === null ? [] : [join(home, "scripts")]),
    ];
    return {
      runScript: (spec, fields) =>
        runScript(
          options.ports.script,
          spec,
          { kind: "route", dirs, cwd: runtime.path ?? home ?? process.cwd(), home, key: (name) => options.env.get(name) },
          fields,
        ),
    };
  }
}
