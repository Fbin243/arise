import { expect, test } from "bun:test";
import { dirNameOf, refFor, varsOf } from "./naming.js";

test("names the working line from the quest id and slug", () => {
  expect(refFor("0123456789abcdef", null)).toBe("arise/01234567");
  expect(refFor("0123456789abcdef", "fix-api")).toBe("arise/fix-api-01234567");
});

test("makes a safe directory name and exposes legacy template variables", () => {
  expect(dirNameOf("arise/fix api")).toBe("arise_fix_api");
  expect(varsOf(null)).toEqual({});
  expect(varsOf("arise/x")).toMatchObject({ branch: "arise/x", "quest.branch": "arise/x" });
});
