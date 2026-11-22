import { expect, test } from "bun:test";
import { waitAction, waitResolveAction } from "./wait.js";
import { parse } from "yaml";

test("wait declares scoped triggers and resolution is a separate strict action", () => {
  expect(waitAction.id).toBe("wait");
  expect(
    waitAction.options.parse(parse("triggers: [{ when: custom.done, then: { uses: wait.resolve, with: { outcome: success } } }]")),
  ).toMatchObject({
    triggers: [{ when: "custom.done" }],
  });
  expect(waitResolveAction.options.safeParse({ outcome: "success", questId: "forbidden" }).success).toBe(false);
});
