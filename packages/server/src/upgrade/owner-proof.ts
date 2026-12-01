import { processLockDeps } from "../boot/home-lock.js";

interface Probe {
  signal(pid: number): void;
  startId(pid: number): string;
}

const realProbe: Probe = {
  signal: (pid) => {
    process.kill(pid, 0);
  },
  startId: processLockDeps.startId,
};

export function assertStoppedOwner(owner: { pid: number; startId: string }, probe: Probe = realProbe): void {
  if (owner.startId === "") throw new Error("owner start identity is unknown");
  try {
    probe.signal(owner.pid);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") return;
    throw new Error("owner liveness could not be proved", { cause: error });
  }
  const actual = probe.startId(owner.pid);
  if (actual === "" || actual === owner.startId) throw new Error("owner is live or cannot be identified");
}
