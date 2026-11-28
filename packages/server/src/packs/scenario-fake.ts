import { FULL_RUNTIME_CAPS, type AgentEvent, type AgentRuntime } from "@arise/sdk/ports";
import type { Recorded } from "./scenario-expect.js";
import type { Scenario } from "./scenario.js";
import { shortOf } from "./layered.js";

type Scripts = Scenario["agents"];
type Reply = string | Record<string, unknown>;

export interface FakeRuntime {
  runtime(id: string): AgentRuntime;
  prompts: Map<string, string[]>;
}

export interface Service {
  url: string;
  requests: Recorded[];
  stop(): void;
}

function replyText(reply: Reply): string {
  return typeof reply === "string" ? reply : JSON.stringify(reply);
}

function fromEvents(events: readonly AgentEvent[]): AsyncIterable<AgentEvent> {
  return {
    [Symbol.asyncIterator]() {
      let at = 0;
      return {
        next: () => {
          const value = events[at];
          at += 1;
          return Promise.resolve(value === undefined ? { value: undefined, done: true } : { value, done: false });
        },
      };
    },
  };
}

function pick(script: Scripts[string], used: number, prompt: string): Reply | undefined | null {
  if (script.match !== undefined) return script.match.find((rule) => prompt.includes(rule.contains))?.reply ?? null;
  const replies = script.replies ?? (script.reply === undefined ? [] : [script.reply]);
  return replies[Math.min(used, replies.length - 1)];
}

export function fakeRuntime(scripts: Scripts): FakeRuntime {
  const prompts = new Map<string, string[]>();
  const used = new Map<string, number>();
  return {
    prompts,
    runtime(id) {
      return {
        id,
        capabilities: FULL_RUNTIME_CAPS,
        start(req) {
          const key = scripts[req.agent] === undefined ? shortOf(req.agent) : req.agent;
          prompts.set(key, [...(prompts.get(key) ?? []), req.prompt]);
          const script = scripts[key];
          const done: AgentEvent = { type: "done", runId: req.runId };
          if (script === undefined) {
            return fromEvents([{ type: "error", message: `the scenario has no scripted reply for agent ${req.agent}` }, done]);
          }
          const at = used.get(key) ?? 0;
          used.set(key, at + 1);
          const reply = pick(script, at, req.prompt);
          if (reply === null)
            return fromEvents([{ type: "error", message: `no scripted reply of agent ${req.agent} matches the prompt` }, done]);
          return fromEvents([
            {
              type: "result",
              runId: req.runId,
              sessionId: `scenario-${req.runId}`,
              text: reply === undefined ? "" : replyText(reply),
              status: "completed",
            },
            done,
          ]);
        },
        abort: () => Promise.resolve(),
      };
    },
  };
}

async function recordedOf(request: Request): Promise<Recorded> {
  const text = await request.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return {
    method: request.method,
    path: new URL(request.url).pathname,
    headers: Object.fromEntries([...request.headers.entries()].map(([key, value]) => [key.toLowerCase(), value])),
    body,
  };
}

export function startService(spec: Scenario["services"][string]): Service {
  const requests: Recorded[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      requests.push(await recordedOf(request));
      return Response.json(spec.response, { status: spec.status });
    },
  });
  return { url: `http://127.0.0.1:${String(server.port)}`, requests, stop: () => void server.stop(true) };
}

export function expand(value: string, services: ReadonlyMap<string, Service>): string {
  return value.replace(/@service:([A-Za-z0-9_-]+)/g, (_whole, name: string) => {
    const service = services.get(name);
    if (service === undefined) throw new Error(`${value} refers to unknown service ${name}`);
    return service.url;
  });
}
