import { agentSurface } from "../packages/client/src/surface-catalog.js";
import { AriseApi } from "../packages/cli/src/api.js";
import { normalizeArguments } from "../packages/cli/src/arguments.js";
import { main } from "../packages/cli/src/main.js";
import { questDispatchCommands } from "../packages/cli/src/quest-surface-command.js";
import { agentParityBaseline, agentParityContractVersion, type ParityMapping } from "./agent-parity-map.js";

export interface CommandShape {
  flags: string[];
  positionals: string[];
  children: Record<string, CommandShape>;
  dispatch: "citty" | "quest-prompt";
}

export interface ParityRecord extends ParityMapping {
  status: "command-mapped" | "gap";
  declaredFlags: string[];
  declaredPositionals: string[];
  issues: string[];
  evidence: "command-schema-only";
  inputCoverage: "not-exhaustively-verified";
  http: { method: string; path: string; risk: string };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function resolveValue(value: unknown): Promise<unknown> {
  return typeof value === "function" ? resolveValue(await value()) : await value;
}

function flagsOf(name: string, definition: Record<string, unknown>): string[] {
  const flags = [`--${name}`];
  if (definition["type"] === "boolean") flags.push(`--no-${name}`);
  const aliases = definition["alias"];
  const values: unknown[] = Array.isArray(aliases) ? aliases : [aliases];
  for (const alias of values) {
    if (typeof alias === "string") flags.push(`${alias.length === 1 ? "-" : "--"}${alias}`);
  }
  return flags;
}

export async function inspectCommand(command: unknown): Promise<CommandShape> {
  const shape: CommandShape = { flags: [], positionals: [], children: {}, dispatch: "citty" };
  const definition = await resolveValue(command);
  if (!record(definition)) throw new Error("Invalid command definition");
  const args = await resolveValue(definition["args"]);
  for (const [name, argument] of Object.entries(record(args) ? args : {})) {
    if (!record(argument)) throw new Error(`Invalid argument: ${name}`);
    if (argument["type"] === "positional") shape.positionals.push(name);
    else shape.flags.push(...flagsOf(name, argument));
  }
  const children = await resolveValue(definition["subCommands"]);
  for (const [name, child] of Object.entries(record(children) ? children : {})) {
    shape.children[name] = await inspectCommand(child);
  }
  shape.flags.sort();
  return shape;
}

export async function inspectMain(): Promise<CommandShape> {
  const shape = await inspectCommand(main);
  const quest = shape.children["quest"];
  if (quest === undefined) throw new Error("Missing quest dispatcher");
  const client = new AriseApi({ baseUrl: "http://127.0.0.1:7777" });
  const dispatched = questDispatchCommands(client);
  for (const [name, command] of Object.entries(dispatched)) quest.children[name] = await inspectCommand(command);
  quest.dispatch = "quest-prompt";
  return shape;
}

function selectedCommand(command: string[], tree: CommandShape): CommandShape | undefined {
  let node: CommandShape | undefined = tree;
  for (const segment of command) node = node?.children[segment];
  return node;
}

export function reviewMapping(mapping: ParityMapping, tree: CommandShape): ParityRecord {
  const node = selectedCommand(mapping.command, tree);
  const issues: string[] = [];
  if (mapping.command.length === 0) issues.push("No named CLI command");
  if (node === undefined) issues.push(`Unregistered command: ${mapping.command.join(" ")}`);
  for (const alternate of mapping.alternateCommands) {
    if (selectedCommand(alternate, tree) === undefined) issues.push(`Unregistered alternative: ${alternate.join(" ")}`);
  }
  const normalized = normalizeArguments(["--json"]);
  if (!normalized.json || normalized.args.length !== 0) issues.push("Global --json unavailable");
  for (const argument of mapping.arguments.filter((word) => word.startsWith("-"))) {
    if (!node?.flags.includes(argument)) issues.push(`Undeclared flag: ${argument}`);
  }
  return {
    ...mapping,
    status: mapping.gaps.length + issues.length === 0 ? "command-mapped" : "gap",
    declaredFlags: [...(node?.flags ?? []), "--json"],
    declaredPositionals: node?.positionals ?? [],
    issues,
    evidence: "command-schema-only",
    inputCoverage: "not-exhaustively-verified",
    http: agentSurface[mapping.operation],
  };
}

export async function agentParityReport() {
  const tree = await inspectMain();
  const records = agentParityBaseline.map((mapping) => reviewMapping(mapping, tree));
  const baseline = new Set<string>(agentParityBaseline.map((mapping) => mapping.operation));
  const deferred = Object.keys(agentSurface)
    .filter((operation) => !baseline.has(operation))
    .sort()
    .map((operation) => ({ operation, status: "deferred" as const, reason: "Added after the reviewed operation baseline" }));
  return {
    version: agentParityContractVersion,
    baselineCount: agentParityBaseline.length,
    catalogCount: Object.keys(agentSurface).length,
    summary: {
      commandMapped: records.filter((row) => row.status === "command-mapped").length,
      knownGaps: records.filter((row) => row.status === "gap").length,
      fullInputParityVerified: 0,
    },
    records,
    deferred,
    removed: agentParityBaseline.filter((mapping) => !(mapping.operation in agentSurface)).map((mapping) => mapping.operation),
    completeness: "Schema validation is not HTTP or complete input fidelity; fixtures establish only their explicit cases.",
  };
}

if (import.meta.main) process.stdout.write(`${JSON.stringify(await agentParityReport(), null, 2)}\n`);
