import { expect, test } from "bun:test";
import type { AriseApi } from "./api.js";
import { formatProblem, runInit, runValidate } from "./config-command.js";

test("formats positional config problems the same way as the API", () => {
  expect(formatProblem({ file: "pipelines/p.yaml", line: 2, col: 5, path: "steps.s.extra", message: 'unknown key "extra"' })).toBe(
    'pipelines/p.yaml:2:5: steps.s.extra unknown key "extra"',
  );
  expect(formatProblem({ file: "config.yaml", line: 1, col: 1, path: "", message: "expected a mapping" })).toBe(
    "config.yaml:1:1: expected a mapping",
  );
});

test("config validate and init call the daemon with the given path", async () => {
  const seen: unknown[] = [];
  const client = {
    validateConfig: async (body: unknown) => {
      seen.push(body);
      return {
        ok: false,
        files: 1,
        problems: [{ file: "p.yaml", line: 2, col: 1, path: "extra", message: "unknown key" }],
      };
    },
    initConfig: async (body: unknown) => {
      seen.push(body);
      return { dir: "/home", created: ["/home/config.yaml"], schemas: 3 };
    },
  } as unknown as AriseApi;
  await runValidate(client, { path: "p.yaml", repo: "r", scope: "project" });
  expect(seen[0]).toEqual({ path: "p.yaml", repo: "r", scope: "project" });
  await runInit(client, { path: "/tmp/x" });
  expect(seen[1]).toEqual({ path: "/tmp/x" });
  await runInit(client, { scope: "user", model: "test/chosen" });
  expect(seen[2]).toEqual({ scope: "user", model: "test/chosen" });
  const ok = {
    validateConfig: async () => ({ ok: true, files: 2, problems: [] }),
    initConfig: async () => ({ dir: "/d", created: [], schemas: 1 }),
  } as unknown as AriseApi;
  await runValidate(ok, {});
  process.exitCode = 0;
});
