import { expect, test } from "bun:test";
import { agentParityBaseline } from "./agent-parity-map.js";
import { agentParityReport, inspectCommand, reviewMapping } from "./agent-parity.js";

test("the reviewed baseline covers all 199 distinct mounted IDs and names actual commands", async () => {
  const report = await agentParityReport();
  expect(report.baselineCount).toBe(199);
  expect(new Set(agentParityBaseline.map((row) => row.operation)).size).toBe(199);
  expect(report.removed).toEqual([]);
  expect(report.catalogCount).toBe(199 + report.deferred.length);
  expect(report.records.flatMap((row) => row.issues.filter((issue) => issue !== "No named CLI command"))).toEqual([]);
  expect(report.records.filter((row) => row.command.length === 0).map((row) => row.operation)).toEqual([]);
  expect(report.summary.knownGaps).toBe(0);
  expect(report.summary.fullInputParityVerified).toBe(0);
});

test("command inspection resolves lazy trees, flags, aliases and positionals", async () => {
  const tree = await inspectCommand({
    subCommands: async () => ({
      read: {
        args: {
          id: { type: "positional" },
          limit: { type: "string", alias: "l" },
          cached: { type: "boolean", alias: ["c", "cache"] },
        },
      },
    }),
  });
  expect(tree.children["read"]?.flags).toEqual(["--cache", "--cached", "--limit", "--no-cached", "-c", "-l"]);
  expect(tree.children["read"]?.positionals).toEqual(["id"]);
  await expect(inspectCommand(null)).rejects.toThrow("Invalid command definition");
  await expect(inspectCommand({ args: { broken: null } })).rejects.toThrow("Invalid argument");
});

test("invented commands and undeclared flags fail even when the catalog ID exists", async () => {
  const tree = await inspectCommand({ subCommands: { logs: { args: { tail: { type: "string" } } } } });
  const mapping = agentParityBaseline.find((row) => row.operation === "daemon_logs_get");
  expect(mapping).toBeDefined();
  if (mapping === undefined) throw new Error("Missing baseline log mapping");
  expect(reviewMapping({ ...mapping, arguments: ["--level", "error"] }, tree).issues).toEqual(["Undeclared flag: --level"]);
  expect(reviewMapping({ ...mapping, command: ["invented"] }, tree).issues).toContain("Unregistered command: invented");
  expect(reviewMapping(mapping, tree).status).toBe("gap");
  expect(reviewMapping(mapping, tree).declaredFlags).toContain("--json");
});
