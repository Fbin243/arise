import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function tree(files: Record<string, string>, prefix = "arise-core-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  for (const [rel, text] of Object.entries(files)) {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

export const AGENTS: Record<string, string> = {
  "config.yaml": "configVersion: 1\n",
  "agents/worker.yaml": "id: worker\nmodel: test/work\naliases:\n  - w1\npermissions:\n  workspace: write\n",
  "agents/second.yaml": "id: second\nmodel: test/work\npermissions:\n  workspace: write\n",
  "agents/scout.yaml": "id: scout\nmodel: test/read\npermissions:\n  workspace: read\n",
  "agents/judge.yaml": "id: judge\nmodel: test/read\npermissions:\n  workspace: read\n",
};
