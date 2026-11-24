import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const ID = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/;

export interface ScaffoldResult {
  dir: string;
  id: string;
  files: string[];
}

function slug(text: string): string {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned === "" ? "pack" : cleaned;
}

export function scaffoldPack(target: string, id: string | undefined): ScaffoldResult {
  const dir = resolve(target);
  const name = slug(basename(dir));
  const packId = id ?? `${slug(basename(dirname(dir)))}/${name}`;
  if (!ID.test(packId)) throw new Error(`pack id must look like owner/name, got ${packId}`);
  if (existsSync(dir) && readdirSync(dir).length > 0) throw new Error(`${dir} is not empty`);
  const action = `${slug(packId.split("/")[1] ?? name)}.hello`;
  const files: Record<string, string> = {
    "arise-pack.yaml": [
      `id: ${packId}`,
      "version: 0.1.0",
      'arise: ">=1.0 <2"',
      "description: Describe what this pack does.",
      "requires:",
      "  bins: [bash]",
      "permissions:",
      "  workspace: none",
      "  repo: false",
      "exports:",
      "  pipelines: [hello]",
      `  actions: [${action}]`,
      "",
    ].join("\n"),
    "README.md": `# ${packId}\n\nInstall with \`arise pack add github:<owner>/<repo>@v0.1.0\`.\n\nRun \`arise pack validate\` and \`arise pack test\` before \`arise pack publish\`.\n`,
    [`actions/${action}.yaml`]: [
      "description: Say hello.",
      "run: scripts/hello.sh",
      "with:",
      "  type: object",
      "  properties:",
      "    name: { type: string }",
      "outputs:",
      "  type: object",
      "  required: [greeting]",
      "  properties:",
      "    greeting: { type: string }",
      "timeout: 10s",
      "",
    ].join("\n"),
    "scripts/hello.sh": '#!/usr/bin/env bash\nset -eu\nprintf \'{"outcome":"success","outputs":{"greeting":"hello"}}\\n\'\n',
    "pipelines/hello.yaml": [
      "description: Run the hello action once.",
      "steps:",
      "  - id: greet",
      `    uses: ${action}`,
      "    with: { name: world }",
      "",
    ].join("\n"),
    "tests/hello.yaml": [
      "description: The hello pipeline completes.",
      "run:",
      "  - start: { pipeline: hello }",
      "expect:",
      "  quests:",
      "    - pipeline: hello",
      "      completed: true",
      "      outputs: { greet: { greeting: hello } }",
      "",
    ].join("\n"),
  };
  const written: string[] = [];
  for (const [path, text] of Object.entries(files)) {
    const full = join(dir, ...path.split("/"));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text, { mode: path.endsWith(".sh") ? 0o755 : 0o644 });
    written.push(path);
  }
  return { dir, id: packId, files: written };
}
