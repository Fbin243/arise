import { ready, startOnboarding, stopOnboarding } from "./agent-onboarding.js";
import { workflowData, workflowMcp } from "./agent-workflow.js";
import type { ServerOptions } from "../../packages/mcp/src/tools.js";
import { join } from "node:path";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null)
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "undefined";
}

export async function semanticsFixture(options: ServerOptions = {}) {
  const fixture = await startOnboarding();
  await ready(fixture);
  const expected: { operation: string; input: string }[] = [];
  const approvals: string[] = [];
  const mcp = await workflowMcp(fixture, {
    ...options,
    approve: async (request) => {
      const index = expected.findIndex((item) => item.operation === request.operation && item.input === canonical(request.input));
      if (request.target !== `http://127.0.0.1:${fixture.port}` || index < 0) return false;
      expected.splice(index, 1);
      approvals.push(request.operation);
      return true;
    },
  });
  return {
    ...mcp,
    fixture,
    approvals,
    allow(operation: string, input: Record<string, unknown>) {
      expected.push({ operation, input: canonical(input) });
    },
    data: (name: string, args: Record<string, unknown> = {}) => workflowData(mcp.client, name, args),
    async restart() {
      fixture.child.kill("SIGTERM");
      const timer = setTimeout(() => fixture.child.kill("SIGKILL"), 7000);
      try {
        await fixture.child.exited;
      } finally {
        clearTimeout(timer);
      }
      fixture.child = Bun.spawn([...fixture.command, "daemon"], {
        cwd: join(fixture.root, "cwd"),
        env: fixture.env,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      await ready(fixture);
    },
    async close() {
      await mcp.client.close();
      await mcp.server.close();
      await stopOnboarding(fixture);
    },
  };
}

export type SemanticsFixture = Awaited<ReturnType<typeof semanticsFixture>>;

export async function semanticWrite(ctx: SemanticsFixture, name: string, operation: string, input: Record<string, unknown>) {
  ctx.allow(operation, input);
  return ctx.data(name, input);
}
