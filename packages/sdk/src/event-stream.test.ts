import { expect, test } from "bun:test";
import { createEventStream } from "./event-stream.js";

test("yields pushed items before close and then ends", async () => {
  const stream = createEventStream<string>();
  const iter = stream[Symbol.asyncIterator]();
  stream.emit("a");
  expect((await iter.next()).value).toBe("a");
  stream.emit("b");
  stream.close();
  expect((await iter.next()).value).toBe("b");
  expect((await iter.next()).done).toBe(true);
});
