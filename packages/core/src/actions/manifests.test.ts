import { expect, test } from "bun:test";
import { caps } from "@arise/sdk/plugin";
import { tree } from "../test-support.js";
import { loadActionManifests, manifestAction } from "./manifests.js";

test("loads a file-declared action from YAML", () => {
  const dir = tree({
    "config.yaml": "configVersion: 2\n",
    "actions/demo.echo.yaml": [
      "id: demo.echo",
      "with: { type: object, properties: { text: { type: string } } }",
      "outputs: { type: object, properties: { text: { type: string } } }",
      "run: echo.py",
    ].join("\n"),
    "scripts/echo.py": "print('ok')\n",
  });
  const [action] = loadActionManifests([{ dir, source: "user" }]);
  expect(action?.id).toBe("demo.echo");
  expect(action?.requires.map((c) => c.id)).toContain("scripts");
  expect(manifestAction({ id: "demo.echo", with: { type: "object" }, outputs: { type: "object" }, run: "echo.py" }).id).toBe("demo.echo");
});

test("manifest run maps script results to outcomes", async () => {
  const action = manifestAction({
    id: "demo.echo",
    with: { type: "object" },
    outputs: { type: "object" },
    run: "echo.py",
    requires: ["events"],
  });
  const run = async (script: unknown) =>
    action.run({
      with: { text: "hi" },
      config: {},
      quest: {
        id: "q",
        repoId: "",
        repoPath: "/repo",
        title: "",
        prompt: "",
        ref: null,
        workdir: null,
        pipeline: "p",
        sessionId: null,
        stage: "s",
        fixLoops: 0,
        needsHuman: false,
      },
      step: { id: "a", stage: "a", rules: { fail: false, revise: false, timeout: false } },
      input: undefined,
      entering: true,
      facts: { get: () => undefined, all: () => ({}) },
      steps: {},
      signal: new AbortController().signal,
      use: <I>(cap: { id: string }): I => {
        if (cap.id === caps.scripts.id) return { run: async () => script } as I;
        throw new Error(cap.id);
      },
    });
  expect(await run({ kind: "failed", detail: "boom" })).toEqual({ kind: "fail", detail: "boom" });
  expect(await run({ kind: "json", value: { outcome: "success", detail: "ok", outputs: { text: "hi" } } })).toEqual({
    kind: "success",
    detail: "ok",
    outputs: { text: "hi" },
  });
  await expect(run({ kind: "text", text: "nope" })).rejects.toThrow("structured");
  await expect(run({ kind: "json", value: { outcome: "nope" } })).rejects.toThrow("invalid outcome");
  expect(() =>
    manifestAction({ id: "demo.echo", with: { type: "object" }, outputs: { type: "object" }, run: "echo.py", requires: ["missing"] }),
  ).toThrow("unknown capability");
  expect(loadActionManifests([{ dir: tree({ "config.yaml": "configVersion: 2\n" }), source: "user" }])).toEqual([]);
});
