import { probeProcessGroup } from "./process-identity.js";

interface SettleClock {
  now(): number;
  sleep(ms: number): Promise<unknown>;
}

const clock: SettleClock = { now: () => performance.now(), sleep: (ms) => Bun.sleep(ms) };

export async function settleProcessGroup(groupId: number, observe = probeProcessGroup, time: SettleClock = clock): Promise<void> {
  const deadline = time.now() + 5000;
  while (time.now() < deadline) {
    if (observe(groupId) === "empty") return;
    await time.sleep(10);
  }
  throw new Error("process group termination could not be confirmed");
}
