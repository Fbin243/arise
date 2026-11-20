import type { WatchHealth, WatchInstanceView } from "./api-types";

const healthTone: Record<WatchHealth["state"], { dot: string; text: string; label: string }> = {
  ok: { dot: "bg-ok", text: "text-ok", label: "healthy" },
  idle: { dot: "bg-line-2", text: "text-dim", label: "idle" },
  stale: { dot: "bg-warn", text: "text-warn", label: "stale" },
  failing: { dot: "bg-bad", text: "text-bad", label: "failing" },
  failed: { dot: "bg-bad", text: "text-bad", label: "failed" },
};

export function healthLook(w: Pick<WatchInstanceView, "health" | "failures">): { dot: string; text: string; label: string } {
  const base = healthTone[w.health.state];
  if (w.health.state === "ok" && w.failures > 0) return { dot: "bg-warn", text: "text-warn", label: "recent failures" };
  return base;
}
