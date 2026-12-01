import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { type ProcessProbeDeps, probeProcess, probeProcessGroup } from "./process-identity.js";

function deps(overrides: Partial<ProcessProbeDeps> = {}): ProcessProbeDeps {
  return {
    platform: "darwin",
    signal: () => undefined,
    read: () => "",
    query: () => " 42 Wed Dec  2 09:00:00 2026\n",
    ...overrides,
  };
}

test("macOS identity includes the targeted pid, group and UTC-tagged start ID", () => {
  expect(probeProcess(123, deps())).toEqual({
    status: "alive",
    identity: { pid: 123, groupId: 42, startId: "utc:Wed Dec  2 09:00:00 2026" },
  });
});

test("Linux stat parsing handles spaces and closing parentheses in process names", () => {
  const fields = ["S", "1", "42", ...Array.from({ length: 16 }, () => "0"), "123456"];
  expect(probeProcess(123, deps({ platform: "linux", read: () => `123 (a worker (test)) ${fields.join(" ")}` }))).toEqual({
    status: "alive",
    identity: { pid: 123, groupId: 42, startId: "123456" },
  });
});

test("only ESRCH establishes death; permissions and unexpected errors are unknown", () => {
  for (const code of ["ESRCH", "EPERM", "EACCES", "EIO"]) {
    const signal = (): void => {
      throw Object.assign(new Error(code), { code });
    };
    expect(probeProcess(123, deps({ signal }))).toEqual({ status: code === "ESRCH" ? "dead" : "unknown" });
  }
  expect(
    probeProcess(
      123,
      deps({
        signal: () => {
          throw new Error("unavailable");
        },
      }),
    ),
  ).toEqual({ status: "unknown" });
});

test("missing, malformed and unavailable identity data is unknown, not death", () => {
  for (const query of ["", "42", "0 Wed Dec 2", "-42 Wed Dec 2", "42 invalid"]) {
    expect(probeProcess(123, deps({ query: () => query }))).toEqual({ status: "unknown" });
  }
  for (const read of ["", "123 (worker) S 1 42", "garbage", "123 (worker) S 1 bad"]) {
    expect(probeProcess(123, deps({ platform: "linux", read: () => read }))).toEqual({ status: "unknown" });
  }
  expect(
    probeProcess(
      123,
      deps({
        query: () => {
          throw new Error("ps unavailable");
        },
      }),
    ),
  ).toEqual({ status: "unknown" });
  expect(probeProcess(123, deps({ platform: "unsupported" }))).toEqual({ status: "unknown" });
});

test("invalid pids are never sent to a process query or signal", () => {
  let signals = 0;
  for (const pid of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    expect(
      probeProcess(
        pid,
        deps({
          signal: () => {
            signals++;
          },
        }),
      ),
    ).toEqual({ status: "unknown" });
  }
  expect(signals).toBe(0);
});

test("real targeted probing identifies this process and its process group", () => {
  const observed = probeProcess(process.pid);
  expect(observed.status).toBe("alive");
  if (observed.status !== "alive") throw new Error("current process could not be identified");
  expect(observed.identity.pid).toBe(process.pid);
  expect(observed.identity.groupId).toBeGreaterThan(0);
  expect(observed.identity.startId).not.toBe("");
});

test("retries transient query timeouts with fresh liveness checks and a fixed attempt limit", () => {
  let queries = 0;
  let signals = 0;
  const transient = deps({
    signal: () => {
      signals++;
    },
    query: () => {
      queries++;
      if (queries < 3) throw Object.assign(new Error("query timed out"), { code: "ETIMEDOUT" });
      return "42 Wed Dec  2 09:00:00 2026";
    },
  });
  expect(probeProcess(123, transient).status).toBe("alive");
  expect({ queries, signals }).toEqual({ queries: 3, signals: 3 });
  queries = 0;
  expect(
    probeProcess(123, {
      ...transient,
      query: () => {
        queries++;
        throw Object.assign(new Error("query timed out"), { code: "ETIMEDOUT" });
      },
    }),
  ).toEqual({ status: "unknown" });
  expect(queries).toBe(3);
  signals = 0;
  queries = 0;
  expect(
    probeProcess(123, {
      ...transient,
      signal: () => {
        signals++;
        if (signals > 1) throw Object.assign(new Error("gone"), { code: "ESRCH" });
      },
    }),
  ).toEqual({ status: "dead" });
});

test("process identity is stable across supervisor and child timezone environments", () => {
  const modulePath = new URL("./process-identity.ts", import.meta.url).pathname;
  const code = `const { probeProcess } = await import(${JSON.stringify(modulePath)}); process.stdout.write(JSON.stringify(probeProcess(${String(process.pid)})));`;
  const observations = ["UTC", "Pacific/Honolulu"].map((timezone) => {
    const result = spawnSync(process.execPath, ["-e", code], { env: { TZ: timezone }, encoding: "utf8", timeout: 5000 });
    expect(result.status).toBe(0);
    return JSON.parse(result.stdout);
  });
  expect(observations[0]).toEqual(observations[1]);
  expect(observations[0]).toMatchObject({ status: "alive" });
}, 15_000);

test("group probing proves emptiness only with ESRCH and never targets unsafe groups", () => {
  const targets: number[] = [];
  expect(probeProcessGroup(42, (pid) => targets.push(pid))).toBe("present");
  expect(targets).toEqual([-42]);
  for (const code of ["ESRCH", "EPERM", "EIO"]) {
    expect(
      probeProcessGroup(42, () => {
        throw Object.assign(new Error(code), { code });
      }),
    ).toBe(code === "ESRCH" ? "empty" : "unknown");
  }
  expect(
    probeProcessGroup(42, () => {
      throw new Error("unavailable");
    }),
  ).toBe("unknown");
  for (const group of [0, 1, -42, Number.NaN, 1.5]) expect(probeProcessGroup(group, (pid) => targets.push(pid))).toBe("unknown");
  expect(targets).toEqual([-42]);
});
