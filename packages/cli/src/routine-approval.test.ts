import { afterEach, expect, spyOn, test } from "bun:test";
import { AriseApi } from "./api.js";
import { outputClient, registerLocalApproval, runOutput } from "./output.js";

afterEach(() => {
  registerLocalApproval();
  process.exitCode = 0;
});

for (const json of [false, true]) {
  test(`repository registration and script testing work unattended with json=${json}`, async () => {
    const calls: string[] = [];
    const client = outputClient(
      new AriseApi({
        fetchImpl: async (url) => {
          calls.push(String(url));
          return Response.json({ ok: true });
        },
      }),
    );
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await runOutput(json, async () => {
        await client.addRepo("/exact/repo");
        await client.testScript({ run: "fixture.py", kind: "step" });
      });
      expect(calls.map((url) => new URL(url).pathname)).toEqual(["/api/repos", "/api/scripts/test"]);
      expect(process.exitCode).not.toBe(1);
    } finally {
      log.mockRestore();
    }
  });
}

for (const json of [false, true]) {
  test(`routine client operations bypass approval with json=${json}`, async () => {
    let calls = 0;
    const client = outputClient(
      new AriseApi({
        fetchImpl: async () => {
          calls++;
          return Response.json({ path: "/dashboard", ok: true });
        },
      }),
    );
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await runOutput(json, async () => {
        await client.routeTest({ text: "preview", source: "cli" });
        await client.doctor();
        await client.initConfig();
        await client.dashboardUrl();
        await client.inspectPack("fixture");
        await client.inspectPackUpdate("owner/name");
        await client.inspectPackRestore();
        await client.searchPacks("fixture", []);
        await client.outdatedPacks();
      });
      expect(calls).toBe(9);
      expect(process.exitCode).not.toBe(1);
    } finally {
      log.mockRestore();
    }
  });
}
