import { expect, test } from "bun:test";
import type { BusEvent } from "@arise/sdk/plugin";
import type { ScriptOutput } from "@arise/sdk/protocol";
import { RoutesSchema } from "../registry/schemas/route.js";
import { resolveRoute, type RouteScripts } from "./resolve.js";
import type { RouteTable } from "./table.js";

function event(payload: Record<string, unknown> = {}): BusEvent {
  return {
    id: "e1",
    name: "request.received",
    source: "ingress:http",
    key: "key",
    createdAt: 1,
    payload: { source: "http", text: "hello", ...payload },
  };
}

function table(routes: unknown[] = []): RouteTable {
  return {
    routes: RoutesSchema.parse(routes),
    channels: new Map([["support", "channel"]]),
    pipelines: new Set(["static", "channel", "script", "explicit", "router"]),
    choices: ["channel", "explicit", "router", "script", "static"],
  };
}

function runner(outputs: ScriptOutput[]): RouteScripts {
  return {
    runScript: () => Promise.resolve(outputs.shift() ?? { kind: "silent" }),
  };
}

test("precedence is explicit then channel then first matching rule, never default pipeline", async () => {
  const t = table([{ pipeline: "static" }, { pipeline: "router" }]);
  expect(await resolveRoute(event({ pipeline: "explicit", channel: "support" }), t)).toMatchObject({
    ok: true,
    pipeline: "explicit",
    route: { by: "explicit", rule: "explicit", request: "e1" },
  });
  expect(await resolveRoute(event({ channel: "support" }), t)).toMatchObject({
    ok: true,
    pipeline: "channel",
    route: { by: "channel", rule: "support" },
  });
  expect(await resolveRoute(event({ channel: "other" }), t)).toMatchObject({
    ok: true,
    pipeline: "static",
    route: { by: "static", rule: "0" },
  });
  expect(await resolveRoute(event({ pipeline: "missing", channel: "support" }), t)).toMatchObject({
    ok: false,
    error: 'unknown or disabled pipeline "missing"',
  });
  expect(await resolveRoute(event(), table())).toMatchObject({ ok: false, error: "no matching route", action: "reject" });
});

test("a leading match.channel route selects the same pipeline as the channel shorthand", async () => {
  const shorthand = table();
  const route = { ...table([{ id: "support", match: { channel: "support" }, pipeline: "channel" }]), channels: new Map<string, string>() };
  const request = event({ channel: "support" });
  const a = await resolveRoute(request, shorthand);
  const b = await resolveRoute(request, route);
  expect(a).toMatchObject({ ok: true, pipeline: "channel", route: { by: "channel", rule: "support" } });
  expect(b).toMatchObject({ ok: true, pipeline: "channel", route: { by: "static", rule: "support" } });
});

test("static routes share trigger match expressions, metadata and typed templates", async () => {
  const t = table([
    { match: { source: "cli" }, pipeline: "explicit" },
    { if: 'event.text == "different"', pipeline: "script" },
    {
      id: "pick",
      match: { "body.kind": "ticket", "headers.x-event": "created" },
      pipeline: "router",
      with: {
        mode: "{{ event.mode }}",
        names: "{{ event.body.names }}",
        key: "{{ eventKey }}",
        source: "{{ eventSource }}",
        name: "{{ eventName }}",
        text: "Request: {{ event.text }}",
      },
    },
  ]);
  const result = await resolveRoute(
    event({
      source: "webhook:a",
      body: { kind: "ticket", names: ["a", "b"] },
      headers: { "x-event": "created" },
      facts: { origin: true, route: "spoof" },
    }),
    t,
  );
  expect(result).toMatchObject({
    ok: true,
    pipeline: "router",
    prompt: "hello",
    route: { by: "static", rule: "pick" },
    with: { mode: "autonomous", names: ["a", "b"], key: "key", source: "ingress:http", name: "request.received", text: "Request: hello" },
    facts: { origin: true, route: { by: "static", request: "e1" } },
  });
  expect(
    await resolveRoute(event(), table([{ if: 'eventSource == "ingress:http" && eventName == "request.received"', pipeline: "static" }])),
  ).toMatchObject({ ok: true });
});

test("script routes run inline with ten second budget and normal event context", async () => {
  const calls: unknown[] = [];
  const scripts: RouteScripts = {
    runScript: (spec, fields) => {
      calls.push({ spec, fields });
      return Promise.resolve({ kind: "json", value: { pipeline: "script", with: { n: 2 }, facts: { extra: true }, prompt: "rewrite" } });
    },
  };
  const result = await resolveRoute(event({ facts: { keep: 1 } }), table([{ id: "by-script", route: "scripts/route.py" }]), scripts);
  expect(result).toMatchObject({
    ok: true,
    pipeline: "script",
    prompt: "rewrite",
    facts: { keep: 1, extra: true, "route.with": { n: 2 } },
    route: { by: "script", rule: "by-script" },
  });
  expect(calls).toEqual([
    {
      spec: { run: "scripts/route.py", args: [], env: {}, timeoutSec: 10 },
      fields: {
        kind: "route",
        event: { source: "http", text: "hello", mode: "interactive", facts: { keep: 1 } },
        eventName: "request.received",
        eventSource: "ingress:http",
        eventKey: "key",
        trigger: "by-script",
      },
    },
  ]);
  expect(await resolveRoute(event(), table([{ route: "r.py" }]), runner([{ kind: "json", value: { pipeline: "script" } }]))).toMatchObject({
    ok: true,
    with: {},
    prompt: "hello",
  });
});

test("silent and ignored script routes fall through, but invalid targets do not", async () => {
  for (const output of [{ kind: "silent" }, { kind: "json", value: { ignore: true } }] satisfies ScriptOutput[]) {
    expect(await resolveRoute(event(), table([{ route: "r.py" }, { pipeline: "static" }]), runner([output]))).toMatchObject({
      ok: true,
      pipeline: "static",
    });
  }
  expect(
    await resolveRoute(
      event(),
      table([{ route: "r.py" }, { pipeline: "static" }]),
      runner([{ kind: "json", value: { pipeline: "missing" } }]),
    ),
  ).toMatchObject({ ok: false, error: 'unknown or disabled pipeline "missing"' });
});

test("script errors are observable and cannot silently become an else reply", async () => {
  const outputs: ScriptOutput[] = [
    { kind: "failed", detail: "timeout", timedOut: true },
    { kind: "text", text: "not json" },
    { kind: "json", value: { confidence: 2 } },
  ];
  for (const output of outputs) {
    const logged: string[] = [];
    const scripts = {
      ...runner([output]),
      onError: (detail: string) => {
        logged.push(detail);
      },
    };
    const result = await resolveRoute(event(), table([{ route: "r.py" }, { else: "reply", deliver: ["local"] }]), scripts);
    expect(result).toMatchObject({ ok: false, action: "reject", deliver: [] });
    expect(result.errors).toHaveLength(1);
    expect(logged).toEqual(result.errors);
  }
  const throws: RouteScripts = { runScript: () => Promise.reject(new Error("broken")) };
  expect((await resolveRoute(event(), table([{ route: "r.py" }]), throws)).errors.join()).toContain("broken");
  const rejects: RouteScripts = { runScript: () => Promise.reject("bad") };
  expect((await resolveRoute(event(), table([{ route: "r.py" }]), rejects)).errors.join()).toContain("bad");
  expect((await resolveRoute(event(), table([{ route: "r.py" }]))).errors.join()).toContain("not configured");
  const result = await resolveRoute(
    event(),
    table([{ route: "r.py" }, { pipeline: "static" }]),
    runner([{ kind: "failed", detail: "bad" }]),
  );
  expect(result).toMatchObject({ ok: true });
  expect(result.errors.join()).toContain("bad");
});

test("filters reuse trigger output conventions for static and script tiers", async () => {
  const t = table([{ pipeline: "static", filter: "f.py", with: { n: "{{ event.n }}" } }]);
  for (const value of [{ n: 1 }, { payload: { n: 1 } }]) {
    expect(await resolveRoute(event(), t, runner([{ kind: "json", value }]))).toMatchObject({ ok: true, prompt: "hello", with: { n: 1 } });
  }
  for (const output of [{ kind: "silent" }, { kind: "json", value: { ignore: true } }] satisfies ScriptOutput[]) {
    expect(await resolveRoute(event(), t, runner([output]))).toMatchObject({ ok: false, errors: [] });
  }
  expect((await resolveRoute(event(), t, runner([{ kind: "failed", detail: "filter failed" }]))).errors.join()).toContain("filter failed");
  expect(
    await resolveRoute(
      event(),
      table([{ route: "r.py", filter: "f.py" }]),
      runner([
        { kind: "json", value: { payload: { n: 1 } } },
        { kind: "json", value: { pipeline: "script" } },
      ]),
    ),
  ).toMatchObject({ ok: true, pipeline: "script" });
});

test("rejections include deterministic suggestions and explicit terminal reply targets", async () => {
  const t = table([{ else: "reply", deliver: ["support"] }]);
  expect(await resolveRoute(event(), t)).toEqual({
    ok: false,
    error: "no matching route",
    suggestions: ["channel", "explicit", "router", "script", "static"],
    action: "reply",
    deliver: ["support"],
    errors: [],
  });
  expect(await resolveRoute(event(), table([{ else: "reject" }]))).toMatchObject({ action: "reject" });
  expect(await resolveRoute({ ...event(), name: "custom.x" }, t)).toMatchObject({ ok: false, error: "expected request.received" });
  expect(await resolveRoute(event({ source: "" }), t)).toMatchObject({ ok: false, action: "reject" });
});
