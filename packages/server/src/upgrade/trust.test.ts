import { expect, test } from "bun:test";
import { TRUSTED_RELEASE_KEYS } from "./trust.js";

test("no release key is trusted until the bootstrap release pins one", () => {
  expect(TRUSTED_RELEASE_KEYS).toEqual([]);
});
