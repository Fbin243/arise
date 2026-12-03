import { expect, test } from "bun:test";
import { transcriptDocuments } from "./transcript-documents";
import { formatDateTime } from "./time";

test("the loaded log index keeps genuine fields under existing keys and omits absent tool content", () => {
  const documents = transcriptDocuments([
    { kind: "reasoning", ts: 1, text: "Considered changes", truncated: false },
    { kind: "prompt", ts: 2, text: "Prompt", truncated: false },
    { kind: "tool", ts: 3, name: "shell", summary: "", input: "\n ", output: " result ", status: "running", truncated: false },
    { kind: "error", ts: 4, text: "Failed" },
    { kind: "tool", ts: 5, name: "read", summary: "Read file", input: "\n file ", output: "\t", status: "completed", truncated: false },
  ]);
  expect(documents).toEqual([
    { key: "0:time", text: formatDateTime(1) }, { key: "0:text", text: "Considered changes" },
    { key: "1:time", text: formatDateTime(2) }, { key: "1:text", text: "Prompt" },
    { key: "2:time", text: formatDateTime(3) }, { key: "2:name", text: "shell" }, { key: "2:output", text: " result " },
    { key: "3:time", text: formatDateTime(4) }, { key: "3:text", text: "Failed" },
    { key: "4:time", text: formatDateTime(5) }, { key: "4:name", text: "read" }, { key: "4:summary", text: "Read file" }, { key: "4:input", text: "\n file " },
  ]);
});
