import { expect, test } from "bun:test";
import { waitAction, waitEventNames } from "./wait.js";

test("wait collects event names from until, failOn and react", () => {
  expect(waitAction.id).toBe("wait");
  expect(
    waitEventNames({
      until: { event: "custom.done", match: {} },
      failOn: { event: "custom.fail", match: {} },
      react: [{ event: "quest.steer", match: {}, agent: "worker", prompt: "x", publish: false }],
    }),
  ).toEqual(["custom.done", "custom.fail", "quest.steer"]);
});
