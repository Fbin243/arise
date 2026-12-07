import { describe, expect, it } from "bun:test";
import { checkFile, nonBlankLines } from "./checks.js";

const messages = (file: string, src: string): string[] => checkFile(file, src).map((v) => v.message);
const numbered = (count: number): string => Array.from({ length: count }, (_, i) => `const a${i} = ${i};`).join("\n");

describe("checkFile", () => {
  it("reports comments and biome-ignore directives", () => {
    expect(messages("packages/core/src/a.ts", "// note\nconst a = 1;")).toEqual(["comments are not allowed"]);
    expect(messages("packages/core/src/a.ts", "// biome-ignore lint: x\nconst a = 1;")).toEqual(["biome-ignore is not allowed"]);
  });

  it("reports references to a consumer project", () => {
    const name = ["fbin", "playground"].join("-");
    expect(messages("packages/core/src/a.ts", `const a = "${name}";`)).toEqual(["never reference a consumer project"]);
  });

  it("limits files to 500 non-blank lines in every package", () => {
    expect(messages("packages/cli/src/big.ts", numbered(501))).toEqual(["file has 501 non-blank lines (max 500)"]);
    expect(messages("packages/server/src/limit.ts", numbered(500))).toEqual([]);
    expect(messages("packages/cli/src/ok.ts", `${numbered(500)}\n\n\n`)).toEqual([]);
    expect(nonBlankLines("a\n\n  \nb\n")).toBe(2);
  });

  it("requires an expect in every test", () => {
    const src = 'it("a", () => {\n  run();\n});';
    expect(checkFile("packages/core/src/a.test.ts", src)).toEqual([
      { file: "packages/core/src/a.test.ts", line: 1, message: "test has no expect" },
    ]);
  });

  it("forbids `as unknown as` in package sources only", () => {
    const src = "const a = b as unknown as T;";
    expect(messages("packages/server/src/a.ts", src)).toEqual(["`as unknown as` is not allowed; narrow the value instead"]);
    expect(messages("packages/server/src/a.test.ts", `${src}\nexpect(a).toBe(a);`)).toEqual([]);
  });

  it("forbids `as never` everywhere in package sources", () => {
    expect(messages("packages/core/src/a.ts", "x as never;")).toEqual(["`as never` is not allowed"]);
    expect(messages("packages/core/src/store/a.ts", "x as never;")).toEqual(["`as never` is not allowed in the store"]);
    expect(messages("packages/cli/src/a.ts", "x as never;")).toEqual(["`as never` is not allowed"]);
  });

  it("forbids swallowed rejections and exceptions", () => {
    const swallowed = [
      "p.catch(() => undefined);",
      "p.catch(() => {});",
      "p.catch(() => null);",
      "p.catch(() => void 0);",
      "try { a(); } catch {}",
      "try { a(); } catch (e) {}",
    ];
    for (const src of swallowed) expect(messages("packages/core/src/a.ts", src)).toHaveLength(1);
    expect(messages("packages/core/src/a.ts", "p.catch((e) => { log(e); });")).toEqual([]);
    expect(messages("packages/core/src/a.test.ts", `p.catch(() => {});\nexpect(1).toBe(1);`)).toEqual([]);
  });

  it("forbids raw child process spawning outside the managed process helpers", () => {
    const message = "spawn child processes through the @arise/sdk managed process helpers";
    for (const src of [
      'const p = Bun.spawn(["git"]);',
      'const p = Bun.spawnSync(["git"]);',
      "await Bun.$`git status`;",
      'import { execa } from "execa";',
      'import { spawn } from "node:child_process";',
      'import { spawn } from "child_process";',
      'const m = await import("execa");',
    ]) {
      expect(messages("packages/adapters/src/a.ts", src)).toEqual([message]);
      expect(messages("packages/builtins/src/a.ts", src)).toEqual([message]);
    }
    expect(messages("packages/sdk/src/managed-process.ts", 'const p = Bun.spawn(["x"]);')).toEqual([]);
    expect(messages("packages/sdk/src/process-supervisor.ts", 'const p = Bun.spawn(["x"]);')).toEqual([]);
    expect(messages("packages/sdk/src/process-query.ts", 'const p = Bun.spawnSync(["x"]);')).toEqual([]);
    expect(messages("packages/sdk/src/other.ts", 'const p = Bun.spawnSync(["x"]);')).toEqual([message]);
    expect(messages("packages/adapters/src/a.test.ts", 'const p = Bun.spawn(["x"]);')).toEqual([]);
    expect(messages("scripts/a.ts", 'const p = Bun.spawn(["x"]);')).toEqual([]);
  });

  it("forbids reporters that discard the error with void", () => {
    expect(messages("packages/core/src/a.ts", "ignoreFailure(p, (message) => { void message; });")).toHaveLength(1);
    expect(messages("packages/core/src/a.ts", "fallbackValue(p, 0, (err) => void err);")).toHaveLength(1);
    expect(messages("packages/core/src/a.ts", "function silent(message: string): void { void message; }")).toHaveLength(1);
    expect(messages("packages/core/src/a.ts", "ignoreFailure(p, (message) => { log.warn(message); });")).toEqual([]);
  });

  it("forbids git identifiers in core and sdk but not elsewhere", () => {
    const src = "const x = out.push(1);\nrunGit();";
    expect(messages("packages/core/src/a.ts", src)).toEqual(['git term "git" does not belong in core']);
    expect(messages("packages/sdk/src/a.ts", src)).toEqual(['git term "git" does not belong in sdk']);
    expect(messages("packages/builtins/src/a.ts", src)).toEqual([]);
    expect(messages("packages/core/src/store/migrations/m1.ts", "ALTER TABLE t RENAME COLUMN worktree TO dir;")).toEqual([]);
  });

  it("forbids domain words in core sources", () => {
    expect(messages("packages/core/src/a.ts", "const github = 1;")).toEqual(['domain word "github" does not belong in core']);
    expect(messages("packages/core/src/a.test.ts", "expect(github).toBe(1);")).toEqual([]);
    expect(messages("packages/builtins/src/a.ts", "const github = 1;")).toEqual([]);
  });

  it("keeps SQL in the store and control state in step_state", () => {
    expect(messages("packages/server/src/a.ts", "db.prepare(sql);")).toEqual(["SQL belongs in packages/core/src/store/"]);
    expect(messages("packages/core/src/store/a.ts", "db.prepare(sql);")).toEqual([]);
    expect(messages("packages/core/src/a.ts", 'facts.set(id, "retry.count", 1);')).toEqual([
      "control state belongs in step_state, not in quest_facts",
    ]);
    expect(messages("packages/core/src/a.ts", "stepState.setPause(id);")).toEqual(["only the fsm writes step control state"]);
    expect(messages("packages/core/src/fsm/a.ts", "stepState.setPause(id);")).toEqual([]);
  });

  it("enforces package layering and builtins imports", () => {
    expect(messages("packages/sdk/src/a.ts", 'import { x } from "@arise/core";')).toEqual(["sdk must not depend on core"]);
    expect(messages("packages/cli/src/a.ts", 'import { x } from "@arise/server/main";')).toEqual([]);
    expect(messages("packages/builtins/src/a.ts", 'import { x } from "@arise/adapters";')).toEqual([
      "builtins must not depend on adapters",
      "builtins may import only @arise/sdk and @arise/client, not @arise/adapters",
    ]);
  });
});

describe("checkFile for desktop", () => {
  it("forbids arise imports in the desktop package", () => {
    expect(messages("packages/desktop/src/a.ts", 'import { x } from "@arise/sdk";')).toEqual(["desktop must not depend on sdk"]);
    expect(messages("packages/desktop/src/a.ts", 'import { x } from "@arise/client";')).toEqual(["desktop must not depend on client"]);
  });

  it("forbids other packages from importing desktop", () => {
    expect(messages("packages/core/src/a.ts", 'import { x } from "@arise/desktop";')).toEqual(["core must not depend on desktop"]);
  });

  it("reports comments in rust sources", () => {
    const src = 'fn a() {} // one\n/// two\nfn b() { let s = "// no"; }';
    expect(checkFile("packages/desktop/src-tauri/src/main.rs", src)).toEqual([
      { file: "packages/desktop/src-tauri/src/main.rs", line: 1, message: "comments are not allowed" },
      { file: "packages/desktop/src-tauri/src/main.rs", line: 2, message: "comments are not allowed" },
    ]);
  });

  it("limits rust files to 500 non-blank lines and rejects consumer references", () => {
    const lines = Array.from({ length: 501 }, (_, i) => `const A${i}: u32 = ${i};`).join("\n");
    expect(messages("packages/desktop/src-tauri/src/big.rs", lines)).toEqual(["file has 501 non-blank lines (max 500)"]);
    const name = ["fbin", "playground"].join("-");
    expect(messages("packages/desktop/src-tauri/src/a.rs", `const A: &str = "${name}";`)).toEqual(["never reference a consumer project"]);
    expect(messages("packages/desktop/src-tauri/src/ok.rs", "fn main() {}")).toEqual([]);
  });
});
