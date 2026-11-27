import { expect, test } from "bun:test";
import { transcriptDocuments } from "./transcript-documents";

test("the loaded log index preserves exact fields, timestamps and placeholders without indexing reasoning", () => {
  const documents = transcriptDocuments([
    { kind: "reasoning", ts: 1, text: "Private thought", truncated: false },
    { kind: "prompt", ts: 2, text: "Prompt", truncated: false },
    { kind: "tool", ts: 3, name: "shell", summary: "", input: "\n ", output: "result", status: "running", truncated: false },
    { kind: "error", ts: 4, text: "Failed" },
  ]);
  expect(documents.map((document) => document.key)).toEqual(["1:time", "1:text", "2:time", "2:name", "2:summary", "2:input", "2:output", "3:time", "3:text"]);
  expect(documents.filter((document) => document.text === "Processing ...")).toHaveLength(2);
  expect(documents.some((document) => document.text === "Private thought")).toBe(false);
  expect(documents.find((document) => document.key === "2:output")?.text).toBe("result");
});
