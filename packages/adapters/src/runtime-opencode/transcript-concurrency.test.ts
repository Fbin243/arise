import { expect, test } from "bun:test";
import { createOpenCodeTranscript, type TranscriptHost } from "./transcript.js";

test("coalesces concurrent readers without retaining stale messages or failed reads", async () => {
  let lists = 0;
  let reads = 0;
  let text = "first";
  let fail = false;
  const host: TranscriptHost = {
    sessions: {
      list: async () => {
        lists += 1;
        return { data: [{ id: "one", cost: 0, time: { created: 1 }, metadata: { questId: "quest" } }], cursor: {} };
      },
      get: async ({ sessionID }) => ({ id: sessionID, cost: 0, time: { created: 1 } }),
    },
    message: {
      list: async () => {
        reads += 1;
        await Promise.resolve();
        if (fail) throw new Error("temporarily unavailable");
        return { data: [{ type: "user", text, time: { created: 1 } }], cursor: {} };
      },
    },
  };
  const port = createOpenCodeTranscript(host);
  const [first, second] = await Promise.all([port.transcript("quest", ["one"]), port.transcript("quest", ["one"])]);
  expect(second).toEqual(first);
  expect({ lists, reads }).toEqual({ lists: 1, reads: 1 });
  text = "updated";
  expect((await port.transcript("quest", ["one"]))[0]?.entries[0]).toMatchObject({ text: "updated" });
  fail = true;
  await expect(port.transcript("quest", ["one"])).rejects.toThrow("temporarily unavailable");
  fail = false;
  text = "recovered";
  expect((await port.transcript("quest", ["one"]))[0]?.entries[0]).toMatchObject({ text: "recovered" });
});

test("bounds parallel session reads and preserves chronological output and quest isolation", async () => {
  let running = 0;
  let peak = 0;
  let reads = 0;
  const host: TranscriptHost = {
    sessions: {
      list: async () => ({ data: [], cursor: {} }),
      get: async ({ sessionID }) => ({ id: sessionID, cost: 0, time: { created: Number(sessionID) } }),
    },
    message: {
      list: async ({ sessionID }) => {
        running += 1;
        peak = Math.max(peak, running);
        reads += 1;
        await Bun.sleep(2);
        running -= 1;
        return { data: [{ type: "user", text: sessionID }], cursor: {} };
      },
    },
  };
  const port = createOpenCodeTranscript(host);
  const ids = Array.from({ length: 12 }, (_, index) => String(index));
  const result = await port.transcript("quest", ids.toReversed());
  expect(result.map((session) => session.sessionId)).toEqual(ids);
  expect(peak).toBe(4);
  await port.transcript("another", ["0"]);
  expect(reads).toBe(13);
});
