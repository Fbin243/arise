import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { runCommand } from "citty";
import { AriseApi, type RoutePreviewView } from "./api.js";
import { formatRoutePreview, parseLabelFlags, routeCommand } from "./route-command.js";

function recorder(reply: RoutePreviewView) {
  const calls: { url: string; body: unknown }[] = [];
  const client = new AriseApi({
    baseUrl: "http://localhost",
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push({ url, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
      return Response.json(reply);
    }) as never,
  });
  return { calls, client };
}

const routed: RoutePreviewView = {
  ok: true,
  pipeline: "chat",
  route: { by: "static", rule: "web" },
  with: { depth: 2 },
  reason: "route web matched",
  router: null,
  problems: [],
};

const rejected: RoutePreviewView = {
  ok: false,
  rejected: "no matching route; pipelines: chat",
  suggestions: ["chat"],
  problems: ["route script failed (x): boom"],
  action: "reply",
  deliver: ["local"],
};

afterEach(() => {
  process.exitCode = 0;
});

describe("route test command", () => {
  it("parses repeated and comma separated labels", () => {
    expect(parseLabelFlags(["a=1,b=2", "c=3"])).toEqual({ a: "1", b: "2", c: "3" });
    expect(() => parseLabelFlags(["broken"])).toThrow("key=value");
  });

  it("posts the request to the dry-run endpoint and prints a readable resolution", async () => {
    const { calls, client } = recorder(routed);
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    await runCommand(
      routeCommand(client, () => "/repo"),
      {
        rawArgs: ["test", "hello", "--channel", "talk", "--label", "team=x", "--pipeline", "chat"],
      },
    );
    expect(calls).toEqual([
      {
        url: "http://localhost/api/routes/test",
        body: { text: "hello", source: "cli", channel: "talk", repo: "/repo", pipeline: "chat", labels: { team: "x" } },
      },
    ]);
    expect(log.mock.calls.flat()).toContain('pipeline: chat\nroute: static web\nreason: route web matched\nwith: {"depth":2}');
    expect(process.exitCode).toBe(0);
    log.mockRestore();
  });

  it("prints JSON and fails the process on a rejection", async () => {
    const { client } = recorder(rejected);
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    await runCommand(
      routeCommand(client, () => undefined),
      { rawArgs: ["test", "hello", "--repo", "r", "--json"] },
    );
    expect(log.mock.calls.flat()).toContain(JSON.stringify(rejected, null, 2));
    expect(process.exitCode).toBe(1);
    log.mockRestore();
  });

  it("formats rejections, replies and router routes", () => {
    expect(formatRoutePreview(rejected)).toBe(
      "rejected: no matching route; pipelines: chat\nwould reply to: local\nproblem: route script failed (x): boom",
    );
    expect(formatRoutePreview({ ...routed, with: {}, router: { pipelines: ["a", "b"] } })).toContain(
      "router: would ask the router to pick from a, b",
    );
  });
});
