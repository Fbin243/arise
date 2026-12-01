import { expect, test } from "bun:test";
import type { TranscriptPageResult, TranscriptPagesPort } from "./transcript-pages.js";

test("bounded transcript capability is independent of legacy transcript reads", async () => {
  const result: TranscriptPageResult = {
    ok: false,
    code: "transcript_page_unsupported",
    error: "Bounded transcript reads are unavailable",
    actionNeeded: "Connect a runtime with bounded message pages",
  };
  const port: TranscriptPagesPort = { transcriptPage: async () => result };
  expect(
    await port.transcriptPage({ questId: "q", sessionId: "s", limit: 20, maxBytes: 65536, signal: new AbortController().signal }),
  ).toEqual(result);
});
