import { expect, test } from "bun:test";
import { setup } from "./test-fixture.js";

for (const [name, args, method, path, body] of [
  ["arise_doctor_quests", {}, "GET", "/health/doctor/quests", undefined],
  ["arise_quest_doctor", { id: "parent" }, "POST", "/quests/parent/doctor", undefined],
  ["arise_quest_doctor_get", { id: "parent" }, "GET", "/quests/parent/doctor", undefined],
  [
    "arise_quest_doctor_decide",
    { id: "parent", child: "doctor", solution: "s1" },
    "POST",
    "/quests/parent/doctor/decide",
    { child: "doctor", solution: "s1" },
  ],
] as const) {
  test(`${name} preserves its exact HTTP scope and body`, async () => {
    const { client, calls } = await setup();
    try {
      expect((await client.callTool({ name, arguments: args })).isError).not.toBe(true);
      expect(calls.at(-1)?.method).toBe(method);
      expect(calls.at(-1)?.url.pathname).toBe(`/api${path}`);
      expect(calls.at(-1)?.body).toEqual(body);
    } finally {
      await client.close();
    }
  });
}
