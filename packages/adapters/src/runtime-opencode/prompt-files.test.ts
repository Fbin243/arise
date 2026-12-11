import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectAgentRun } from "@arise/core";
import type { Host } from "../opencode-client.js";
import { inlinesFile, promptFiles } from "./prompt-files.js";
import { createOpenCodeRuntime } from "./runtime.js";
import { fakeHost, req } from "./runtime-fixture.js";

function withFiles(run: (dir: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "arise-prompt-files-"));
  return run(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

test("only images and PDFs are inlined as prompt files", () => {
  expect(inlinesFile({ name: "a.png", mime: "image/png", path: "/a" })).toBe(true);
  expect(inlinesFile({ name: "a.pdf", mime: "application/pdf", path: "/a" })).toBe(true);
  expect(inlinesFile({ name: "a.svg", mime: "image/svg+xml", path: "/a" })).toBe(false);
  expect(inlinesFile({ name: "a.txt", mime: "text/plain", path: "/a" })).toBe(false);
});

test("inline files become base64 data URIs and other files are left to the prompt text", async () => {
  await withFiles(async (dir) => {
    writeFileSync(join(dir, "shot.png"), Buffer.from([1, 2, 3]));
    writeFileSync(join(dir, "notes.txt"), "hello");
    const files = await promptFiles([
      { name: "shot.png", mime: "image/png", path: join(dir, "shot.png") },
      { name: "notes.txt", mime: "text/plain", path: join(dir, "notes.txt") },
    ]);
    expect(files).toEqual([{ uri: "data:image/png;base64,AQID", name: "shot.png" }]);
    expect(await promptFiles(undefined)).toEqual([]);
  });
});

test("the runtime sends inline files with the prompt", async () => {
  await withFiles(async (dir) => {
    writeFileSync(join(dir, "shot.png"), Buffer.from([1, 2, 3]));
    const host: Host = fakeHost();
    const sent: unknown[] = [];
    const prompt = host.sessions.prompt;
    host.sessions.prompt = async (input) => {
      sent.push(input.files);
      return prompt(input);
    };
    const runtime = await createOpenCodeRuntime({ host, warn: () => undefined });
    try {
      await collectAgentRun(runtime, { ...req, files: [{ name: "shot.png", mime: "image/png", path: join(dir, "shot.png") }] });
      await collectAgentRun(runtime, { ...req, runId: "r2", sessionId: "ses-1" });
      expect(sent).toEqual([[{ uri: "data:image/png;base64,AQID", name: "shot.png" }], undefined]);
    } finally {
      await runtime.close();
    }
  });
});
