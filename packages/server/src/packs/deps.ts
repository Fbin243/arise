import { maxSatisfying, satisfies, valid } from "semver";
import { remoteTags } from "./source.js";
import { parseSpec, specText, withRef } from "./spec.js";
import { type PlannedPack, type StageContext, discardPlanned, stagePack } from "./stage.js";
import type { Manifest } from "./manifest.js";
import { PackError } from "./tree.js";

export interface KnownPack {
  id: string;
  version: string;
  manifest: Manifest | undefined;
}

export interface DepInput {
  root: PlannedPack;
  installed: readonly KnownPack[];
  ctx: StageContext;
  cwd: string;
}

export interface DepResult {
  extra: PlannedPack[];
  versions: Record<string, string>;
}

interface Chosen {
  version: string;
  planned: PlannedPack | undefined;
}

type Constraints = Map<string, Map<string, string>>;

const MAX_ROUNDS = 64;

function tagVersion(tag: string): string | null {
  const stripped = tag.replace(/^v/, "");
  return valid(stripped) === stripped ? stripped : null;
}

function addConstraints(constraints: Constraints, by: string, manifest: Manifest): void {
  for (const [dep, range] of Object.entries(manifest.requires.packs)) {
    const known = constraints.get(dep) ?? new Map<string, string>();
    known.set(by, range);
    constraints.set(dep, known);
  }
}

function dropConstraints(constraints: Constraints, by: string): void {
  for (const known of constraints.values()) known.delete(by);
}

function satisfiesAll(version: string, ranges: ReadonlyMap<string, string>): boolean {
  return [...ranges.values()].every((range) => satisfies(version, range));
}

function describe(dep: string, ranges: ReadonlyMap<string, string>): string {
  return `${dep} is required as ${[...ranges].map(([by, range]) => `${range} by ${by}`).join(", ")}`;
}

function sourceFor(dep: string, hints: ReadonlyMap<string, string>, cwd: string) {
  return parseSpec(hints.get(dep) ?? `github:${dep}`, cwd);
}

async function choose(
  dep: string,
  ranges: ReadonlyMap<string, string>,
  hints: ReadonlyMap<string, string>,
  input: DepInput,
): Promise<PlannedPack> {
  const spec = sourceFor(dep, hints, input.cwd);
  if (spec.kind !== "github" && spec.kind !== "git") {
    const planned = await stagePack(spec, input.ctx);
    if (planned.id === dep && satisfiesAll(planned.version, ranges)) return planned;
    discardPlanned([planned]);
    throw new PackError(`${describe(dep, ranges)} but ${specText(spec)} provides ${planned.id}@${planned.version}`);
  }
  const tags = await remoteTags(spec, input.ctx.source);
  const byVersion = new Map(
    tags.flatMap(({ tag, commit }) => {
      const version = tagVersion(tag);
      return version === null ? [] : [[version, { tag, commit }] as const];
    }),
  );
  const candidates = [...byVersion.keys()].filter((version) => satisfiesAll(version, ranges));
  const failures: string[] = [];
  while (candidates.length > 0) {
    const best = maxSatisfying(candidates, "*");
    if (best === null) break;
    candidates.splice(candidates.indexOf(best), 1);
    const found = byVersion.get(best);
    if (found === undefined) continue;
    const planned = await stagePack(withRef(spec, found.tag), input.ctx, found.commit);
    if (planned.id === dep && planned.version === best) return planned;
    discardPlanned([planned]);
    failures.push(`${found.tag} contains ${planned.id}@${planned.version}`);
  }
  throw new PackError(
    `no version of ${describe(dep, ranges)} (${byVersion.size} tags checked${failures.length === 0 ? "" : `; ${failures.join("; ")}`})`,
  );
}

function findCycle(root: string, edges: ReadonlyMap<string, string[]>): string[] | undefined {
  const stack: string[] = [];
  const done = new Set<string>();
  const visit = (id: string): string[] | undefined => {
    const at = stack.indexOf(id);
    if (at >= 0) return [...stack.slice(at), id];
    if (done.has(id)) return undefined;
    stack.push(id);
    for (const next of edges.get(id) ?? []) {
      const cycle = visit(next);
      if (cycle !== undefined) return cycle;
    }
    stack.pop();
    done.add(id);
    return undefined;
  };
  return visit(root);
}

export function conflictProblems(selected: ReadonlyMap<string, { version: string; manifest: Manifest | undefined }>): string[] {
  const out: string[] = [];
  for (const [id, pack] of selected) {
    for (const [other, range] of Object.entries(pack.manifest?.conflicts ?? {})) {
      const found = selected.get(other);
      if (found !== undefined && satisfies(found.version, range))
        out.push(`${id}@${pack.version} conflicts with ${other}@${found.version} (${range})`);
    }
  }
  return out;
}

export async function resolveDependencies(input: DepInput): Promise<DepResult> {
  const created: PlannedPack[] = [];
  try {
    return await solve(input, created);
  } catch (error) {
    discardPlanned(created);
    throw error;
  }
}

interface Selected {
  version: string;
  manifest: Manifest | undefined;
}

class Solver {
  readonly constraints: Constraints = new Map();
  readonly chosen = new Map<string, Chosen>();
  private readonly hints: Map<string, string>;
  private readonly known: Map<string, KnownPack>;

  constructor(
    private readonly input: DepInput,
    private readonly created: PlannedPack[],
  ) {
    const { root } = input;
    this.hints = new Map(Object.entries(root.manifest.requires.sources));
    this.known = new Map(input.installed.filter((pack) => pack.id !== root.id).map((pack) => [pack.id, pack] as const));
    for (const pack of this.known.values()) {
      if (pack.manifest !== undefined) addConstraints(this.constraints, `${pack.id}@${pack.version}`, pack.manifest);
    }
    addConstraints(this.constraints, `${root.id}@${root.version}`, root.manifest);
  }

  private async pick(dep: string, ranges: ReadonlyMap<string, string>): Promise<boolean> {
    const current = this.chosen.get(dep);
    if (current !== undefined && satisfiesAll(current.version, ranges)) return false;
    const installed = this.known.get(dep);
    if (installed !== undefined && satisfiesAll(installed.version, ranges)) {
      this.chosen.set(dep, { version: installed.version, planned: undefined });
      return true;
    }
    if (current?.planned !== undefined) {
      dropConstraints(this.constraints, `${dep}@${current.version}`);
      discardPlanned([current.planned]);
      this.created.splice(this.created.indexOf(current.planned), 1);
    }
    const planned = await choose(dep, ranges, this.hints, this.input);
    this.created.push(planned);
    for (const [id, hint] of Object.entries(planned.manifest.requires.sources)) if (!this.hints.has(id)) this.hints.set(id, hint);
    planned.explicit = false;
    this.chosen.set(dep, { version: planned.version, planned });
    addConstraints(this.constraints, `${planned.id}@${planned.version}`, planned.manifest);
    return true;
  }

  async settle(): Promise<void> {
    const rootId = this.input.root.id;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      let changed = false;
      for (const [dep, ranges] of [...this.constraints]) {
        if (ranges.size === 0 || dep === rootId) continue;
        changed = (await this.pick(dep, ranges)) || changed;
      }
      if (!changed) return;
    }
    throw new PackError("dependency resolution did not settle");
  }

  unsatisfied(): string[] {
    const rootId = this.input.root.id;
    const out: string[] = [];
    for (const [dep, ranges] of this.constraints) {
      if (ranges.size === 0) continue;
      const version = dep === rootId ? this.input.root.version : (this.chosen.get(dep)?.version ?? this.known.get(dep)?.version);
      if (version === undefined) out.push(describe(dep, ranges));
      else if (!satisfiesAll(version, ranges)) out.push(`${describe(dep, ranges)} but ${version} is installed`);
    }
    return out;
  }

  selection(): Map<string, Selected> {
    const { root } = this.input;
    const selected = new Map<string, Selected>([[root.id, { version: root.version, manifest: root.manifest }]]);
    for (const [id, pack] of this.known) selected.set(id, { version: pack.version, manifest: pack.manifest });
    for (const [id, pick] of this.chosen)
      selected.set(id, { version: pick.version, manifest: pick.planned?.manifest ?? this.known.get(id)?.manifest });
    return selected;
  }
}

async function solve(input: DepInput, created: PlannedPack[]): Promise<DepResult> {
  const solver = new Solver(input, created);
  await solver.settle();
  const unsatisfied = solver.unsatisfied();
  if (unsatisfied.length > 0) throw new PackError(unsatisfied.join("; "));
  const selected = solver.selection();
  const edges = new Map([...selected].map(([id, pick]) => [id, Object.keys(pick.manifest?.requires.packs ?? {})] as const));
  const cycle = findCycle(input.root.id, edges);
  if (cycle !== undefined) throw new PackError(`dependency cycle: ${cycle.join(" -> ")}`);
  const conflicts = conflictProblems(selected);
  if (conflicts.length > 0) throw new PackError(conflicts.join("; "));
  const extra = [...solver.chosen.values()].flatMap((pick) => (pick.planned === undefined ? [] : [pick.planned]));
  const versions = Object.fromEntries([...selected].map(([id, pick]) => [id, pick.version]));
  return { extra, versions };
}
