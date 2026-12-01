import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineCommand } from "citty";

let runtime: (() => Promise<void>) | undefined;

export function registerMcpRuntime(runner?: () => Promise<void>): void {
  runtime = runner;
}

async function runMcp(): Promise<void> {
  if (runtime !== undefined) {
    await runtime();
    return;
  }
  const source = resolve(import.meta.dir, "../../mcp/src/main.ts");
  if (!existsSync(source) || process.execPath.includes("$bunfs")) {
    throw new Error("MCP runtime is unavailable in this binary; install a build with MCP support");
  }
  const child = Bun.spawn([process.execPath, source], { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  const code = await child.exited;
  if (code !== 0) process.exitCode = code;
}

export function mcpCommand() {
  return defineCommand({
    meta: { name: "mcp", description: "Serve the agent tools over stdio" },
    subCommands: {
      serve: defineCommand({ meta: { name: "serve", description: "Run the MCP stdio server" }, run: runMcp }),
    },
  });
}
