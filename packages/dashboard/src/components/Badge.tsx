import type { ReactNode } from "react";
import type { Source } from "../apiTypes";

export type BadgeTone = "neutral" | "accent" | "ok" | "warn" | "bad" | "info";

const tones: Record<BadgeTone, string> = {
  neutral: "border-line bg-white/6 text-muted",
  accent: "border-accent/30 bg-accent/12 text-pill-agent",
  ok: "border-ok/30 bg-ok/12 text-ok",
  warn: "border-warn/30 bg-warn/12 text-warn",
  bad: "border-bad/30 bg-bad/12 text-bad",
  info: "border-accent-2/30 bg-accent-2/12 text-pill-review",
};

const sourceTone: Record<Source, BadgeTone> = { builtin: "info", user: "accent", project: "ok" };

export function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full border px-2 py-px text-3xs font-medium ${tones[tone]}`}>{children}</span>;
}

export function SourceBadge({ source }: { source: Source }) {
  return <Badge tone={sourceTone[source]}>{source}</Badge>;
}

export function EnabledBadge({ enabled }: { enabled: boolean }) {
  return <Badge tone={enabled ? "ok" : "neutral"}>{enabled ? "enabled" : "disabled"}</Badge>;
}
