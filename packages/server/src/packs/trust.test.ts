import { API_VERSION } from "@arise/sdk/plugin";
import { describe, expect, test } from "bun:test";
import { helloFiles } from "./hello-pack.js";
import { UNSANDBOXED, inspectDir } from "./trust.js";
import { manifestText, tempDir, writeTree } from "./test-support.js";

const context = { apiVersion: API_VERSION, which: (bin: string) => (bin === "bun" ? "/usr/bin/bun" : null) };

function inspect(files: Record<string, string>, executable: string[] = []) {
  const dir = tempDir();
  writeTree(dir, files, executable);
  return inspectDir(dir, context);
}

describe("trust inspection", () => {
  test("lists scripts, permissions, secrets and binaries without running anything", () => {
    const { report, problems } = inspect(
      helloFiles({
        requires: { env: ["QUEUE_URL"], bins: ["missing-tool"] },
        permissions: { network: ["api.example.com"], workspace: "write", secrets: ["TOKEN"] },
      }),
    );
    expect(problems).toEqual([]);
    expect(report?.scripts.map((s) => s.path)).toEqual(["scripts/filter.ts", "scripts/say.ts"]);
    expect(report?.scripts.find((s) => s.path === "scripts/say.ts")).toMatchObject({
      interpreter: "bun",
      referencedBy: ["actions/hello.say.yaml"],
    });
    expect(report?.permissions.network).toEqual(["api.example.com"]);
    expect(report?.secrets).toEqual(["TOKEN"]);
    expect(report?.bins).toEqual([
      { name: "bun", found: true },
      { name: "missing-tool", found: false },
    ]);
    expect(report?.warnings).toEqual(
      expect.arrayContaining(["binary missing-tool was not found on PATH", "the pack asks to write to the quest workspace"]),
    );
    expect(report?.provides.pipelines).toEqual(["greet"]);
    expect(report?.unsandboxed).toBe(UNSANDBOXED);
  });

  test("reports shebang interpreters and commands of declared runtimes", () => {
    const { report } = inspect(
      {
        ...helloFiles(),
        "scripts/tool": "#!/usr/bin/env ruby\nputs 1\n",
        "runtimes/agent.yaml": "command: my-agent\nargs: [--acp]\n",
        "mcps/m.yaml": "command: scripts/tool\n",
      },
      ["scripts/tool"],
    );
    expect(report?.scripts.find((s) => s.path === "scripts/tool")).toMatchObject({
      interpreter: "ruby",
      executable: true,
      referencedBy: ["mcps/m.yaml"],
    });
    expect(report?.commands).toEqual([{ file: "runtimes/agent.yaml", command: "my-agent" }]);
  });

  test("blocks embedded secrets without echoing them", () => {
    const token = `ghp_${"A1".repeat(20)}`;
    const { problems } = inspect({
      ...helloFiles(),
      "scripts/leak.ts": `const t = "${token}";`,
      "agents/a.yaml": "apiKey: hunter2hunter2\nname: A\n",
      "webhooks/literal.yaml": "secret: short\n",
    });
    expect(problems.some((p) => p.includes("scripts/leak.ts:1") && p.includes("GitHub token"))).toBe(true);
    expect(problems.some((p) => p.includes("agents/a.yaml") && p.includes("apiKey holds a literal value"))).toBe(true);
    expect(problems.join("\n")).not.toContain(token);
    expect(problems.join("\n")).not.toContain("hunter2");
    expect(problems.join("\n")).toContain("webhooks/literal.yaml: secret holds a literal value");
  });

  test("accepts env var names as secret references", () => {
    const { problems } = inspect({ ...helloFiles(), "webhooks/h.yaml": "secret: HOOK_SECRET\nparser: scripts/filter.ts\n" });
    expect(problems.some((p) => p.includes("literal"))).toBe(false);
  });

  test("blocks undeclared environment use, missing scripts, bad exports and an incompatible arise range", () => {
    const { problems } = inspect({
      ...helloFiles({ arise: ">=2.0 <3", exports: { pipelines: ["ghost"] } }),
      "channels/c.yaml": "send: scripts/missing.py\nenv: [SLACK_TOKEN]\n",
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("channels/c.yaml: uses SLACK_TOKEN but the manifest declares it"),
        expect.stringContaining("references scripts/missing.py which is not in the pack"),
        expect.stringContaining("exports.pipelines: ghost does not exist"),
        expect.stringContaining("requires arise >=2.0 <3"),
      ]),
    );
  });

  test("returns the manifest problems when there is no valid manifest", () => {
    const dir = tempDir();
    writeTree(dir, { "arise-pack.yaml": manifestText({ id: "bad" }) });
    expect(inspectDir(dir, context).manifest).toBeUndefined();
    expect(inspectDir(dir, context).problems.length).toBeGreaterThan(0);
  });

  test("inline shell commands are part of the trust review", () => {
    const { report } = inspect({
      ...helloFiles(),
      "pipelines/shell.yaml": "steps:\n  - id: run\n    uses: script\n    with: { shell: 'echo visible' }\n",
    });
    expect(report?.commands).toContainEqual({ file: "pipelines/shell.yaml", command: "echo visible" });
  });
});
