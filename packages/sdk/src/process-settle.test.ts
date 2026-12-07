import { expect, test } from "bun:test";
import { settleProcessGroup } from "./process-settle.js";

test("managed completion waits until the entire group is absent", async () => {
  let now = 0;
  const groups: number[] = [];
  await settleProcessGroup(
    202,
    (group) => {
      groups.push(group);
      return now < 30 ? "present" : "empty";
    },
    {
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
    },
  );
  expect(now).toBe(30);
  expect(groups).toEqual([202, 202, 202, 202]);
});

test("unknown or surviving groups never authorize successful completion", async () => {
  for (const status of ["unknown", "present"] as const) {
    let now = 0;
    await expect(
      settleProcessGroup(202, () => status, {
        now: () => now,
        sleep: async (ms) => {
          now += ms;
        },
      }),
    ).rejects.toThrow("termination could not be confirmed");
    expect(now).toBe(5000);
  }
});
