import { describe, expect, it } from "bun:test";
import type { BoundMcp } from "@arise/sdk/ports";
import { mcpConfig, resolveRefs } from "./mcp-attach.js";

const env = (name: string) => ({ TOKEN: "t0", URL: "https://x.test" })[name as "TOKEN" | "URL"];
const local: BoundMcp = { id: "files", description: "", command: "mcp-files", args: ["--ro"], env: { KEY: "$TOKEN" }, headers: {} };
const remote: BoundMcp = { id: "web", description: "", args: [], url: "https://mcp.test", env: {}, headers: { Authorization: "$TOKEN" } };

describe("mcp configuration", () => {
  it("resolves env references written with or without braces and rejects unset ones", () => {
    expect(resolveRefs({ A: "$TOKEN", B: ["$", "{TOKEN}"].join(""), C: "TOKEN" }, env)).toEqual({ A: "t0", B: "t0", C: "t0" });
    expect(() => resolveRefs({ A: "$MISSING" }, env)).toThrow("references unset variable MISSING");
  });

  it("builds local and remote server configs", () => {
    expect(mcpConfig(local, env)).toEqual({ type: "local", command: ["mcp-files", "--ro"], environment: { KEY: "t0" } });
    expect(mcpConfig(remote, env)).toEqual({ type: "remote", url: "https://mcp.test", headers: { Authorization: "t0" } });
    expect(() => mcpConfig({ id: "bad", description: "", args: [], env: {}, headers: {} }, env)).toThrow("needs command or url");
  });
});
