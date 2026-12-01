import { expect, test } from "bun:test";
import { projectTranscriptPage } from "./transcript-page-projection.js";

test("projects text only and distinguishes content truncation from continuation", () => {
  const page = projectTranscriptPage(
    {
      data: [
        { id: "m", type: "user", time: { created: 1 }, text: "x".repeat(5000) },
        { id: "s", type: "system", time: { created: 2 }, text: "private-system" },
        { id: "a", type: "assistant", time: { created: 3 }, content: [{ type: "text" }, { type: "reasoning", text: "private" }] },
      ],
      cursor: {},
    },
    3,
  );
  expect(page?.messages[0]?.text).toHaveLength(4000);
  expect(page?.messages[0]?.truncated).toBe(true);
  expect(page?.messages[1]?.text).toBe("");
  expect(page?.messages[2]?.text).toBe("");
  expect(page?.next).toBeNull();
});

test("malformed cursor and excessive message counts have no partial projection", () => {
  expect(projectTranscriptPage({ data: [], cursor: { next: 7 } }, 1)).toBeNull();
  expect(projectTranscriptPage({ data: [1, 2], cursor: {} }, 1)).toBeNull();
  expect(projectTranscriptPage({ data: [], cursor: { next: "opaque" } }, 1)?.next).toBe("opaque");
});

test("recognizable multiline private keys and signed tokens never leave the text projection", () => {
  const privateKey = "-----BEGIN PRIVATE KEY-----\nfixture-private-material\n-----END PRIVATE KEY-----";
  const signedToken = "eyJfixture.header-signature.payload-signature";
  const page = projectTranscriptPage(
    {
      data: [{ id: "m", type: "user", time: { created: 1 }, text: `${privateKey}\n${signedToken}\nordinary text` }],
      cursor: {},
    },
    1,
  );
  expect(page?.messages[0]?.text).toBe("[REDACTED]\n[REDACTED]\nordinary text");
  expect(JSON.stringify(page)).not.toContain("fixture-private-material");
  expect(JSON.stringify(page)).not.toContain(signedToken);
});
