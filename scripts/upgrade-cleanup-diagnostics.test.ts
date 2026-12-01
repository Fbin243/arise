import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Journal, journalDir } from "../packages/server/src/upgrade/journal.ts";
import { cleanupFailure, retainCleanupEvidence } from "./upgrade-cleanup-diagnostics.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-cleanup-diagnostics-")));
  roots.push(root);
  const home = join(root, "home");
  mkdirSync(join(home, "logs"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, "state"), { mode: 0o700 });
  const operation = crypto.randomUUID();
  const journal = new Journal(journalDir(home, operation));
  journal.append("worker-ready", { pid: process.pid });
  journal.append("rolled-back");
  writeFileSync(join(home, "state/upgrade.lock"), JSON.stringify({ pid: process.pid, startId: "fixture-start", token: "do-not-print" }));
  writeFileSync(join(home, "logs/upgrade-worker.log"), "fixture worker stack\n");
  return { home, dest: join(root, "arise"), evidence: join(root, "evidence"), operation, redactions: ["fixture-api-value"] };
}

test("failure diagnostics preserve the original error and emit bounded redacted fixture evidence", () => {
  const input = fixture();
  const workerLog = `${"prefix-not-in-tail\n".repeat(1000)}fixture worker stack\nfixture-api-value\nAuthorization: unsafe\n`;
  writeFileSync(join(input.home, "logs/upgrade-worker.log"), workerLog);
  let output = "";
  const original = new Error("product fixture timed out: worker cleanup");
  const result = cleanupFailure(original, {
    ...input,
    write: (text) => {
      output = text;
    },
  });
  expect(result).toBe(original);
  expect(output).toContain("root cause UNPROVEN");
  expect(output).toContain("rolled-back");
  expect(output).toContain('"pid":');
  expect(output).toContain("fixture worker stack");
  expect(output).not.toContain("fixture-api-value");
  expect(output).not.toContain("unsafe");
  expect(output).not.toContain("do-not-print");
  expect(output.length).toBeLessThan(17_000);
  expect(readFileSync(join(input.evidence, "upgrade-worker.log"), "utf8")).toBe(workerLog);
  expect(readFileSync(join(input.evidence, "cleanup-diagnostics.json"), "utf8")).not.toContain("fixture-api-value");
});

test("successful cleanup can retain private evidence without manufacturing a failure", () => {
  const input = fixture();
  writeFileSync(join(journalDir(input.home, input.operation), "result.json"), JSON.stringify({ outcome: "rolled-back" }));
  retainCleanupEvidence(input);
  expect(readFileSync(join(input.evidence, "cleanup-diagnostics.json"), "utf8")).toContain('"result":"rolled-back"');
  expect(readFileSync(join(input.evidence, "upgrade-worker.log"), "utf8")).toBe("fixture worker stack\n");
});

test("missing files and failed private retention are reported without masking cleanup", () => {
  const input = fixture();
  rmSync(join(input.home, "logs/upgrade-worker.log"));
  writeFileSync(input.evidence, "not a directory");
  let output = "";
  const original = new Error("cleanup failed");
  expect(
    cleanupFailure(original, {
      ...input,
      write: (text) => {
        output = text;
      },
    }),
  ).toBe(original);
  expect(output).toContain("diagnosticError");
  expect(output).toContain("[private evidence]");
});

test("a failed diagnostic sink retains both errors and the original cause", () => {
  const input = fixture();
  const original = new Error("cleanup failed");
  const sinkError = new Error("stderr unavailable");
  const result = cleanupFailure(original, {
    ...input,
    write: () => {
      throw sinkError;
    },
  });
  expect(result).toBeInstanceOf(AggregateError);
  if (!(result instanceof AggregateError)) throw new Error("expected aggregate diagnostic error");
  expect(result.errors).toEqual([original, sinkError]);
  expect(result.cause).toBe(original);
});

test("a symlink worker log is not read or privately copied", () => {
  const input = fixture();
  const source = join(input.home, "logs/upgrade-worker.log");
  rmSync(source);
  const unrelated = join(input.home, "unrelated");
  writeFileSync(unrelated, "unrelated-sensitive-content");
  symlinkSync(unrelated, source);
  let output = "";
  const original = new Error("cleanup failed");
  expect(
    cleanupFailure(original, {
      ...input,
      write: (text) => {
        output = text;
      },
    }),
  ).toBe(original);
  expect(output).not.toContain("unrelated-sensitive-content");
  expect(output).toContain("diagnosticError");
});

test("result and transaction evidence expose only selected fixture fields", () => {
  const input = fixture();
  writeFileSync(
    join(journalDir(input.home, input.operation), "result.json"),
    JSON.stringify({ outcome: "rolled-back", extra: "hidden-extra" }),
  );
  let output = "";
  const original = new Error("cleanup failed");
  expect(
    cleanupFailure(original, {
      ...input,
      write: (text) => {
        output = text;
      },
    }),
  ).toBe(original);
  expect(output).toContain('"result":"rolled-back"');
  expect(output).toContain('"startId":"fixture-start"');
  expect(output).not.toContain("hidden-extra");
  expect(output).not.toContain("do-not-print");
});
