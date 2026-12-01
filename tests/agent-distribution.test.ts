import { afterEach, describe, expect, test } from "bun:test";
import { link, mkdtemp, mkdir, readFile, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentConnectionExport,
  bundledAgentSkills,
  distributeAgentSkills,
  type AgentDistributionOptions,
  type AgentSelection,
  type AgentLocalApproval,
} from "../packages/cli/src/agent-distribution.js";

const temporary: string[] = [];

afterEach(async () => {
  for (const root of temporary.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "arise agent export ")));
  temporary.push(root);
  const user = join(root, "home");
  const project = join(root, "project");
  const source = join(root, "source");
  await Promise.all([user, project, source].map((path) => mkdir(path)));
  const options: AgentDistributionOptions = {
    roots: { user, project, source },
    executable: join(root, "installed path", "arise"),
    authorize: async () => true,
    readSkills: async () => [
      {
        name: "arise-setup",
        files: { "SKILL.md": "---\nname: arise-setup\n---\nsetup", "references/offline.md": "offline reference" },
      },
    ],
  };
  const selection = { agent: "opencode", scope: "user", dest: join(user, "manual skills") };
  return { root, options, selection };
}

async function apply(options: AgentDistributionOptions, selection: AgentSelection, operation: "install" | "remove") {
  const preview = await distributeAgentSkills(options, selection, operation);
  if (!("approval" in preview)) throw new Error("Missing preview approval");
  return distributeAgentSkills(options, { ...selection, apply: true, approval: preview.approval }, operation);
}

describe("offline external agent distribution", () => {
  test("dry runs never create a destination, install is idempotent and references are owned", async () => {
    const { options, selection } = await fixture();
    const preview = await distributeAgentSkills(options, selection, "install");
    expect(preview).toMatchObject({ applied: false, manualExport: true });
    expect(await Bun.file(join(selection.dest, ".arise-agent-skills.json")).exists()).toBe(false);
    await apply(options, selection, "install");
    await apply(options, selection, "install");
    expect(await readFile(join(selection.dest, "arise-setup/references/offline.md"), "utf8")).toBe("offline reference");
    const verified = await distributeAgentSkills(options, selection, "verify");
    expect(verified).toMatchObject({ ok: true, owned: true });
    expect(verified.files).toHaveLength(2);
  });

  test("changed references conflict with install and removal and survive both", async () => {
    const { options, selection } = await fixture();
    await apply(options, selection, "install");
    const reference = join(selection.dest, "arise-setup/references/offline.md");
    await writeFile(reference, "user changed reference");
    expect(await distributeAgentSkills(options, selection, "verify")).toMatchObject({ ok: false });
    await expect(distributeAgentSkills(options, { ...selection, apply: true }, "install")).rejects.toThrow("Modified");
    await expect(distributeAgentSkills(options, { ...selection, apply: true }, "remove")).rejects.toThrow("Modified");
    expect(await readFile(reference, "utf8")).toBe("user changed reference");
  });

  test("removal deletes only owned files after approval and preserves unrelated work", async () => {
    const { options, selection } = await fixture();
    await apply(options, selection, "install");
    const unrelated = join(selection.dest, "arise-setup/notes.md");
    await writeFile(unrelated, "private notes");
    expect(await distributeAgentSkills(options, selection, "remove")).toMatchObject({ applied: false });
    expect(await Bun.file(join(selection.dest, "arise-setup/SKILL.md")).exists()).toBe(true);
    await apply(options, selection, "remove");
    expect(await readFile(unrelated, "utf8")).toBe("private notes");
    expect(await Bun.file(join(selection.dest, ".arise-agent-skills.json")).exists()).toBe(false);
    await expect(distributeAgentSkills(options, { ...selection, apply: true }, "remove")).rejects.toThrow("No ownership");
  });

  test("unowned content is never adopted or overwritten even when identical", async () => {
    const { options, selection } = await fixture();
    await mkdir(join(selection.dest, "arise-setup"), { recursive: true });
    const path = join(selection.dest, "arise-setup/SKILL.md");
    await writeFile(path, "---\nname: arise-setup\n---\nsetup");
    await expect(distributeAgentSkills(options, { ...selection, apply: true }, "install")).rejects.toThrow("Unowned");
    expect(await readFile(path, "utf8")).toContain("setup");
  });

  test("scope, destination, client and approval flags are explicit", async () => {
    const { options, selection } = await fixture();
    await expect(distributeAgentSkills(options, { agent: selection.agent, scope: selection.scope }, "install")).rejects.toThrow("--dest");
    await expect(distributeAgentSkills(options, { ...selection, agent: "" }, "install")).rejects.toThrow("--agent");
    await expect(distributeAgentSkills(options, { ...selection, scope: "" }, "install")).rejects.toThrow("--scope");
    await expect(distributeAgentSkills(options, { ...selection, apply: true, dryRun: true }, "install")).rejects.toThrow("mutually");
    expect(await distributeAgentSkills(options, { ...selection, agent: "unknown-client" }, "install")).toMatchObject({
      manualExport: true,
    });
    await expect(distributeAgentSkills(options, { ...selection, apply: true }, "install")).rejects.toThrow("Approval required");
    const preview = await distributeAgentSkills(options, selection, "install");
    if (!("approval" in preview)) throw new Error("Missing preview approval");
    await expect(
      distributeAgentSkills(
        options,
        {
          ...selection,
          dest: join(options.roots.user, "different export"),
          apply: true,
          approval: preview.approval,
        },
        "install",
      ),
    ).rejects.toThrow("Approval required");
  });

  test("rejects traversal, outside scope, source-tree writes, symlink destinations and files", async () => {
    const { root, options, selection } = await fixture();
    for (const dest of [join(root, "outside"), `${selection.dest}/../escape`, "relative"]) {
      await expect(distributeAgentSkills(options, { ...selection, dest }, "install")).rejects.toThrow();
    }
    const sourceOptions = { ...options, roots: { ...options.roots, source: options.roots.user } };
    await expect(distributeAgentSkills(sourceOptions, selection, "install")).rejects.toThrow("Source-tree");
    const linkedDirectory = join(options.roots.user, "linked");
    await symlink(options.roots.project, linkedDirectory);
    await expect(distributeAgentSkills(options, { ...selection, dest: join(linkedDirectory, "skills") }, "install")).rejects.toThrow(
      "Symbolic",
    );
    await mkdir(join(selection.dest, "arise-setup"), { recursive: true });
    await symlink(join(root, "missing-target"), join(selection.dest, "arise-setup/SKILL.md"));
    await expect(distributeAgentSkills(options, selection, "install")).rejects.toThrow("Symbolic");
    expect(await Bun.file(join(root, "missing-target")).exists()).toBe(false);
  });

  test("project and user destinations cannot cross scopes or ownership", async () => {
    const { options, selection } = await fixture();
    await apply(options, selection, "install");
    await expect(distributeAgentSkills(options, { ...selection, scope: "project" }, "install")).rejects.toThrow("scope root");
    await expect(distributeAgentSkills(options, { ...selection, agent: "codex" }, "remove")).rejects.toThrow("different agent");
    const projectSelection = { ...selection, scope: "project", dest: join(options.roots.project, "export") };
    await apply(options, projectSelection, "install");
    expect(await distributeAgentSkills(options, projectSelection, "verify")).toMatchObject({ ok: true });
    expect(await distributeAgentSkills(options, selection, "verify")).toMatchObject({ ok: true });
  });

  test("malformed manifests and unsafe bundle paths fail before writes", async () => {
    const { options, selection } = await fixture();
    const invalid = { ...options, readSkills: async () => [{ name: "arise-setup", files: { "SKILL.md": "text", "../escape": "bad" } }] };
    await expect(distributeAgentSkills(invalid, { ...selection, apply: true }, "install")).rejects.toThrow("Invalid bundled");
    await mkdir(selection.dest);
    await writeFile(join(selection.dest, ".arise-agent-skills.json"), '{"version":1,"files":[]}');
    await expect(distributeAgentSkills(options, selection, "verify")).rejects.toThrow("Invalid ownership");
    expect(await Bun.file(join(options.roots.user, "escape")).exists()).toBe(false);
    await expect(bundledAgentSkills({ ...options, readSkills: async () => [] })).rejects.toThrow("unavailable");
  });

  test("content-bound approval rejects changed bundles; untouched owned files can update", async () => {
    const { options, selection } = await fixture();
    const preview = await distributeAgentSkills(options, selection, "install");
    if (!("approval" in preview)) throw new Error("Missing preview approval");
    const updated = {
      ...options,
      readSkills: async () => [{ name: "arise-setup", files: { "SKILL.md": "updated setup", "references/offline.md": "new reference" } }],
    };
    await expect(distributeAgentSkills(updated, { ...selection, apply: true, approval: preview.approval }, "install")).rejects.toThrow(
      "Approval",
    );
    await apply(options, selection, "install");
    await apply(updated, selection, "install");
    expect(await readFile(join(selection.dest, "arise-setup/SKILL.md"), "utf8")).toBe("updated setup");
    const obsolete = { ...options, readSkills: async () => [{ name: "arise-setup", files: { "SKILL.md": "only setup" } }] };
    await expect(distributeAgentSkills(obsolete, selection, "install")).rejects.toThrow("obsolete");
  });

  test("manifest symlinks and hard-linked skill files never cause writes outside ownership", async () => {
    const { root, options, selection } = await fixture();
    await apply(options, selection, "install");
    const skill = join(selection.dest, "arise-setup/SKILL.md");
    const outside = join(root, "outside skill");
    await link(skill, outside);
    await expect(distributeAgentSkills(options, { ...selection, apply: true }, "install")).rejects.toThrow("Hard-linked");
    await expect(distributeAgentSkills(options, { ...selection, apply: true }, "remove")).rejects.toThrow("Hard-linked");
    await unlink(outside);
    const manifest = join(selection.dest, ".arise-agent-skills.json");
    const saved = await readFile(manifest, "utf8");
    await writeFile(outside, saved);
    await unlink(manifest);
    await symlink(outside, manifest);
    await expect(distributeAgentSkills(options, selection, "verify")).rejects.toThrow("Symbolic");
    expect(await readFile(outside, "utf8")).toBe(saved);
  });

  test("hashes alone never establish consent; trusted authorization receives the exact normalized operation", async () => {
    const { options, selection } = await fixture();
    const preview = await distributeAgentSkills(options, selection, "install");
    if (!("approval" in preview)) throw new Error("Missing preview approval");
    const applySelection = { ...selection, apply: true, approval: preview.approval };
    const noBroker: AgentDistributionOptions = {
      roots: options.roots,
      executable: options.executable,
      readSkills: async () => bundledAgentSkills(options),
    };
    await expect(distributeAgentSkills(noBroker, applySelection, "install")).rejects.toMatchObject({ code: "APPROVAL_CHANNEL_REQUIRED" });
    await expect(distributeAgentSkills({ ...options, authorize: async () => false }, applySelection, "install")).rejects.toMatchObject({
      code: "APPROVAL_DENIED",
    });
    expect(await Bun.file(join(selection.dest, ".arise-agent-skills.json")).exists()).toBe(false);
    const requests: Readonly<AgentLocalApproval>[] = [];
    await distributeAgentSkills(
      {
        ...options,
        authorize: async (request) => {
          requests.push(request);
          return true;
        },
      },
      applySelection,
      "install",
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      operation: "install",
      dest: selection.dest,
      agent: selection.agent,
      scope: selection.scope,
      requestHash: preview.approval,
    });
    expect(requests[0]?.files).toHaveLength(2);
  });

  test("changes made while authorization waits are not overwritten or removed", async () => {
    const { options, selection } = await fixture();
    await apply(options, selection, "install");
    const file = join(selection.dest, "arise-setup/SKILL.md");
    const waiting = {
      ...options,
      authorize: async () => {
        await writeFile(file, "modified while awaiting consent");
        return true;
      },
    };
    await expect(apply(waiting, selection, "remove")).rejects.toThrow("Modified");
    expect(await readFile(file, "utf8")).toBe("modified while awaiting consent");
  });

  test("manual MCP export has absolute argv with spaces, no secret or guessed config shape", async () => {
    const { options, selection } = await fixture();
    const result = agentConnectionExport(options, selection);
    expect(result.command).toEqual([options.executable, "mcp", "serve"]);
    expect(result).toMatchObject({ manual: true, supportedAdapter: false });
    expect(result.environment).toEqual({});
    expect(() => agentConnectionExport(options, { ...selection, apply: true })).toThrow("unverified");
    expect(() => agentConnectionExport({ ...options, executable: "arise" }, selection)).toThrow("absolute");
    expect(await Bun.file(join(selection.dest, "opencode.json")).exists()).toBe(false);
    expect(
      agentConnectionExport({ ...options, ariseHome: join(options.roots.user, "arise home"), apiUrl: "http://127.0.0.1:9876" }, selection)
        .environment,
    ).toEqual({ ARISE_HOME: join(options.roots.user, "arise home"), ARISE_API_URL: "http://127.0.0.1:9876" });
    for (const apiUrl of [
      "https://remote.invalid",
      "http://token@127.0.0.1:7777",
      "http://127.0.0.1:7777/path",
      "http://127.0.0.1:7777?key=secret",
    ]) {
      expect(() => agentConnectionExport({ ...options, apiUrl }, selection)).toThrow("loopback");
    }
  });
});
