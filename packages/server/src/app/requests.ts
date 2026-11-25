import { join } from "node:path";
import {
  RejectedSchema,
  RequestSchema,
  type RequestPayload,
  type RouteDecision,
  type RouteResult,
  RoutedSchema,
  type RouteScripts,
  resolveRoute,
  routeTable,
  runScript,
} from "@arise/core";
import type { BusEvent } from "@arise/sdk/plugin";
import type { ConfigRuntime, QuestRuntime, RepoRuntime } from "./config-runtime.js";
import type { Kernel } from "./kernel.js";
import { finishStart, prepareStart, questExtras } from "./quest-create.js";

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
  ) {}

  async submit(input: RequestInput): Promise<RequestOutcome> {
    const known = input.key === undefined ? undefined : this.known(input.key);
    if (known !== undefined) return known;
    const parsed = RequestSchema.safeParse(payloadOf(input));
    if (!parsed.success) throw new Error(`invalid request: ${parsed.error.message}`);
    const repo = input.repo === undefined || input.repo === "" ? undefined : this.config.repoByRef(input.repo);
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
    return result.ok ? await this.accept(received, result, repo) : await this.reject(received, result);
  }

  private async reject(received: Received, result: Extract<RouteResult, { ok: false }>): Promise<RequestOutcome> {
    const { event, payload, input } = received;
    const { store, bus } = this.kernel;
    const error = described(result.error, result.suggestions);
    const rejection = { ok: false as const, error, suggestions: result.suggestions, problems: result.errors };
    const fresh = store.withTx(() => {
      if (bus.emit("request.received", { ...payload }, emitOptions(received)) === undefined) return false;
      bus.emit("request.rejected", { request: event.id, error, suggestions: result.suggestions }, emitOptions(received, false));
      return true;
    });
    if (!fresh) return this.known(input.key ?? "") ?? rejection;
    if (result.action === "reply" && result.deliver.length > 0) await this.reply(result.deliver, error);
    return rejection;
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
    return parsed.success ? { ok: false, error: parsed.data.error, suggestions: parsed.data.suggestions, problems: [] } : undefined;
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
