import { ready, startOnboarding, stopOnboarding } from "./agent-onboarding.js";
import { workflowData, workflowMcp } from "./agent-workflow.js";
import type { ServerOptions } from "../../packages/mcp/src/tools.js";
import { join } from "node:path";

export async function semanticsFixture(options: ServerOptions = {}) {
  const fixture = await startOnboarding();
  await ready(fixture);
  const mcp = await workflowMcp(fixture, options);
  return {
    ...mcp,
    fixture,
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
