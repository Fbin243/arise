import { expect, test } from "bun:test";
import { assertStoppedOwner } from "./owner-proof.js";

test("only explicit absence or a positively different process start proves a stale owner", () => {
  const owner = { pid: 42, startId: "old" };
  expect(() =>
    assertStoppedOwner(owner, {
      signal: () => {
        throw Object.assign(new Error("gone"), { code: "ESRCH" });
      },
      startId: () => "",
    }),
  ).not.toThrow();
  expect(() => assertStoppedOwner(owner, { signal: () => {}, startId: () => "new" })).not.toThrow();
  for (const code of ["EPERM", "EIO", "EINVAL"]) {
    expect(() =>
      assertStoppedOwner(owner, {
        signal: () => {
          throw Object.assign(new Error("unknown"), { code });
        },
        startId: () => "",
      }),
    ).toThrow();
  }
  for (const start of ["", "old"]) expect(() => assertStoppedOwner(owner, { signal: () => {}, startId: () => start })).toThrow();
  expect(() => assertStoppedOwner({ ...owner, startId: "" })).toThrow("unknown");
});
