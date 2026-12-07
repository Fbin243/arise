import { expect, test } from "bun:test";
import type { TranscriptEntry } from "./api";
import { backgroundJobs, backgroundLaunch, backgroundResult, shortJobId } from "./transcript-background";

const prompt = (text: string, ts = 10): TranscriptEntry => ({ kind: "prompt", ts, text, truncated: false });
const launch = (id: string, ts = 5): Extract<TranscriptEntry, { kind: "tool" }> => ({
  kind: "tool", ts, name: "shell", summary: "go build", input: "{\"background\":true}", status: "completed", truncated: false,
  output: `Command moved to the background (shell ID: ${id}).\nPID: 83448\nYou will be notified automatically when the command finishes.`,
});
const result = `<background-result kind="shell" id="sh_24ebb0c78001KotdWE2vrAAMgZ" state="completed" command="RUN="$PWD/.arise-evidence/run"
cd "$RUN/src" && go build -o "$RUN/bin" . > "$RUN/build.log" 2>&1">
(no output)

Exit code: 1
</background-result>`;

test("a background result prompt parses its id, raw quoted command, output and exit code", () => {
  expect(backgroundResult(prompt(result))).toEqual({
    id: "sh_24ebb0c78001KotdWE2vrAAMgZ",
    kind: "shell",
    state: "completed",
    command: "RUN=\"$PWD/.arise-evidence/run\"\ncd \"$RUN/src\" && go build -o \"$RUN/bin\" . > \"$RUN/build.log\" 2>&1",
    output: "(no output)\n\nExit code: 1",
    exitCode: 1,
  });
});

test("results without a command or exit line still parse, and plain prompts do not", () => {
  expect(backgroundResult(prompt("<background-result id=\"sh_1\" state=\"failed\">\nboom\n</background-result>"))).toEqual({
    id: "sh_1", kind: "shell", state: "failed", command: "", output: "boom", exitCode: null,
  });
  expect(backgroundResult(prompt("<background-result id=\"sh_2\" state=\"completed\" command=\"go test\">\nok\n</background-result>"))?.exitCode).toBe(0);
  expect(backgroundResult(prompt("<background-result id=\"sh_3\" command=\"sleep 9\">\n(no output)\n\nExit code: 143 (SIGTERM)\n</background-result>"))?.exitCode).toBe(143);
  expect(backgroundResult(prompt("Implement the plan"))).toBeNull();
  expect(backgroundResult(prompt("<background-result state=\"completed\">\nx\n</background-result>"))).toBeNull();
  expect(backgroundResult(prompt("<background-result id=\"sh_1\""))).toBeNull();
  expect(backgroundResult({ kind: "text", ts: 1, text: result, truncated: false })).toBeNull();
});

test("a background launch is read from the tool output", () => {
  expect(backgroundLaunch(launch("sh_abc"))).toBe("sh_abc");
  expect(backgroundLaunch({ ...launch("sh_abc"), output: "done" })).toBeNull();
  expect(backgroundLaunch(prompt("shell ID: sh_abc"))).toBeNull();
});

test("jobs join launches with their results and stay running until a result arrives", () => {
  const jobs = backgroundJobs([launch("sh_24ebb0c78001KotdWE2vrAAMgZ"), launch("sh_open", 6), prompt(result, 20), prompt("<background-result id=\"sh_orphan\">\nok\nExit code: 0\n</background-result>", 30)]);
  expect(jobs.get("sh_24ebb0c78001KotdWE2vrAAMgZ")).toEqual({ id: "sh_24ebb0c78001KotdWE2vrAAMgZ", launched: 5, finished: 20, state: "completed", exitCode: 1 });
  expect(jobs.get("sh_open")).toEqual({ id: "sh_open", launched: 6, finished: null, state: null, exitCode: null });
  expect(jobs.get("sh_orphan")).toEqual({ id: "sh_orphan", launched: 30, finished: 30, state: "completed", exitCode: 0 });
});

test("job ids shorten only when long", () => {
  expect(shortJobId("sh_1")).toBe("sh_1");
  expect(shortJobId("sh_24ebb0c78001KotdWE2vrAAMgZ")).toBe("sh_24ebb0c…");
});
