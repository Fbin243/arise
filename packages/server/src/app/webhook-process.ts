import { eventContext, eventsOf, isScriptRef, renderString, repoScope, runScript, scriptDirs } from "@arise/core";
import type { EmittedEvent } from "@arise/sdk/plugin";
import { deliver } from "../infra/deliver.js";
import type { QuestService } from "./quest-service.js";
import type { Resolved } from "./webhook-router.js";

export interface Outcome {
  status: number;
  body: string;
  outcome: "ok" | "ignored" | "error";
  events: number;
  actions: number;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export interface HookSource {
  id: string;
  repoId?: string | undefined;
}

export function emitAll(engine: QuestService, hook: HookSource, events: EmittedEvent[], errors: string[]): number {
  let n = 0;
  for (const ev of events) {
    try {
      const done = engine.bus.emit(ev.name, ev.payload, {
        source: `hook:${hook.id}`,
        ...repoScope(hook.repoId),
        ...(ev.key === undefined ? {} : { key: ev.key }),
        ...(ev.keyLabel === undefined ? {} : { keyLabel: ev.keyLabel }),
      });
      if (done !== undefined) n++;
    } catch (e) {
      errors.push(message(e));
    }
  }
  return n;
}

export interface Transformed {
  ignore: string | null;
  view: HookPayload;
  events: EmittedEvent[];
  notify: string;
  failed: boolean;
}

export interface HookPayload extends Record<string, unknown> {
  body: unknown;
  headers: Record<string, string>;
  query?: Record<string, string>;
  repo: string;
}

const STRUCTURED = ["body", "events", "notify", "repo", "ignore"];

export interface DeliveryInput {
  r: Resolved;
  id: string;
  raw: string;
  secret: string | undefined;
}

export async function transform(engine: QuestService, input: DeliveryInput, view: HookPayload): Promise<Transformed> {
  const { r, id, raw } = input;
  const ref = r.entry.value.parser;
  const same: Transformed = { ignore: null, view, events: [], notify: "", failed: false };
  if (ref === undefined || !isScriptRef(ref)) return same;
  const out = await runScript(
    engine.ports.script,
    { run: ref, args: [], env: {}, timeoutSec: 300 },
    {
      kind: "webhook",
      dirs: scriptDirs(r.entry.path, engine.home),
      cwd: r.repo?.path ?? engine.home ?? process.cwd(),
      home: engine.home,
      key: (name) => engine.env(name),
      extraEnv: { ARISE_HOOK_ID: id },
    },
    { webhook: { id }, headers: view.headers, raw, body: view.body },
  );
  if (out.kind === "failed") return { ...same, ignore: out.detail, failed: true };
  if (out.kind === "silent") return { ...same, ignore: "silent" };
  if (out.kind === "text") return { ...same, view: { ...view, body: { text: out.text } } };
  const v = out.value;
  if (v["ignore"] === true) return { ...same, ignore: "ignored by script" };
  if (!STRUCTURED.some((k) => k in v)) return { ...same, view: { ...view, body: v } };
  const body = "body" in v ? v["body"] : view.body;
  const repo = typeof v["repo"] === "string" ? v["repo"] : view.repo;
  const events = eventsOf(v["events"]);
  return {
    ignore: null,
    view: { ...view, body, repo },
    events,
    notify: typeof v["notify"] === "string" ? v["notify"] : "",
    failed: false,
  };
}

export async function parsed(engine: QuestService, input: DeliveryInput, view: HookPayload, errors: string[]) {
  const { r, id, raw, secret } = input;
  const def = r.entry.value;
  if (def.parser === undefined || isScriptRef(def.parser)) return { view, events: 0, stop: false };
  const provider = r.set.provider(def.parser);
  if (provider === undefined) throw new Error(r.set.explain("webhook provider", def.parser));
  try {
    const res = await provider.def.parse(
      { headers: view.headers, raw, secret, body: view.body },
      {
        config: provider.ext.config,
        env: (name) => engine.env(name),
        repos: () => [...engine.config.repos.values()].map((x) => ({ id: x.id, path: x.path, name: x.name })),
        warn: (text) => {
          errors.push(text);
        },
        eventKeys: (name, prefix, labels) =>
          Object.hasOwn(provider.ext.def?.events ?? {}, name) ? engine.store.eventKeys(name, prefix, labels) : [],
      },
    );
    const next = { ...view, repo: res.repoPath ?? "" };
    const events = emitAll(engine, { id, repoId: r.repo?.id }, res.events, errors);
    return { view: next, events, stop: res.repoPath === undefined && def.then.length === 0 };
  } catch (e) {
    errors.push(message(e));
    return { view, events: 0, stop: false };
  }
}

export async function processDelivery(engine: QuestService, input: DeliveryInput, start: HookPayload, count = 1): Promise<Outcome> {
  const { r, id } = input;
  const def = r.entry.value;
  const errors: string[] = [];
  const t = await transform(engine, input, start);
  if (t.ignore !== null) return { status: 200, body: `ignored: ${t.ignore}`, outcome: "ignored", events: 0, actions: 0 };
  let events = emitAll(engine, { id, repoId: r.repo?.id }, t.events, errors);
  if (t.notify !== "" && def.deliver.length > 0)
    await deliver(engine, def.deliver, { area: "hooks", source: id, title: id, text: t.notify });
  if (def.deliverOnly) {
    const text = renderString(
      def.prompt ?? "",
      eventContext({
        payload: { ...t.view, coalesced: count },
        name: `hook.${id}`,
        source: `hook:${id}`,
        key: null,
      }),
    );
    const sent = await deliver(engine, def.deliver, { area: "hooks", source: id, title: id, text });
    return { status: 200, body: sent.join("; "), outcome: sent.some((s) => s.includes("failed")) ? "error" : "ok", events, actions: 0 };
  }
  const p = await parsed(engine, input, t.view, errors);
  events += p.events;
  if (p.stop) return { status: 202, body: "repo not registered", outcome: "ignored", events, actions: 0 };
  const body = errors.length > 0 ? errors.join("; ") : `events ${events}, actions 0`;
  return { status: errors.length > 0 ? 500 : 200, body, outcome: errors.length > 0 ? "error" : "ok", events, actions: 0 };
}
