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

export const BOTS: Record<string, string> = {
  "bots/worker.yaml": "id: worker\nmodel: test/work\naccess: worktree-write\naliases: [w1]\n",
  "bots/second.yaml": "id: second\nmodel: test/work\naccess: worktree-write\n",
  "bots/scout.yaml": "id: scout\nmodel: test/read\naccess: read-only\n",
  "bots/judge.yaml": "id: judge\nmodel: test/read\naccess: read-only\n",
};
