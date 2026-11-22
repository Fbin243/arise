import { describe, expect, it } from "bun:test";
import type { BoundMcp } from "@arise/sdk/ports";
import { createMcpAttacher, mcpConfig, mcpServerName, resolveRefs } from "./mcp-attach.js";
import type { Host } from "./opencode-client.js";

const env = (name: string) => ({ TOKEN: "t0", URL: "https://x.test" })[name as "TOKEN" | "URL"];
const local: BoundMcp = { id: "files", description: "", command: "mcp-files", args: ["--ro"], env: { KEY: "$TOKEN" }, headers: {} };
const remote: BoundMcp = { id: "web", description: "", args: [], url: "https://mcp.test", env: {}, headers: { Authorization: "$TOKEN" } };

describe("mcp attach", () => {
  it("resolves env references written with or without braces and rejects unset ones", () => {
    expect(resolveRefs({ A: "$TOKEN", B: ["$", "{TOKEN}"].join(""), C: "TOKEN" }, env)).toEqual({ A: "t0", B: "t0", C: "t0" });
    expect(() => resolveRefs({ A: "$MISSING" }, env)).toThrow("references unset variable MISSING");
  });

  it("builds local and remote server configs and names servers after the mcp id", () => {
    expect(mcpConfig(local, env)).toEqual({ type: "local", command: ["mcp-files", "--ro"], environment: { KEY: "t0" } });
    expect(mcpConfig(remote, env)).toEqual({ type: "remote", url: "https://mcp.test", headers: { Authorization: "t0" } });
    expect(() => mcpConfig({ id: "bad", description: "", args: [], env: {}, headers: {} }, env)).toThrow("needs command or url");
    expect(mcpServerName("files")).toBe("arise-files");
  });

  it("attaches each server once per directory and again when its config changes", async () => {
    const added: string[] = [];
    const host = {
      mcp: {
        add: async (a: { server: string; location: { directory: string } }) => void added.push(`${a.server}@${a.location.directory}`),
      },
    };
    const attach = createMcpAttacher(host as unknown as Host, env);
    await attach("/a", [local, remote]);
    await attach("/a", [local]);
    await attach("/b", [local]);
    expect(added).toEqual(["arise-files@/a", "arise-web@/a", "arise-files@/b"]);
    await attach("/a", [{ ...local, args: ["--rw"] }]);
    expect(added).toHaveLength(4);
  });

  it("names the server when attaching fails", async () => {
    const host = {
      mcp: {
        add: async () => {
          throw new Error("down");
        },
      },
    };
    await expect(createMcpAttacher(host as unknown as Host, env)("/a", [local])).rejects.toThrow("mcp files attach failed: down");
  });
});
