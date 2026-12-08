import type { ReactNode } from "react";
import type { Source } from "../api";

export type BadgeTone = "neutral" | "accent" | "ok" | "warn" | "bad" | "info";

const tones: Record<BadgeTone, string> = {
  neutral: "border-line-2 text-muted",
  accent: "border-accent/45 text-accent",
  ok: "border-ok/45 text-ok",
  warn: "border-warn/45 text-warn",
  bad: "border-bad/45 text-bad",
  info: "border-line-2 bg-panel-2 text-fg",
};

const sourceTone: Record<Source, BadgeTone> = { builtin: "info", user: "accent", project: "ok" };

export function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span
      title={typeof children === "string" ? children : undefined}
      className={`inline-flex max-w-full items-center truncate border px-1.5 py-px font-mono text-3xs leading-4 ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function SourceBadge({ source }: { source: Source }) {
  return <Badge tone={sourceTone[source]}>{source}</Badge>;
}

export function EnabledBadge({ enabled }: { enabled: boolean }) {
  return <Badge tone={enabled ? "ok" : "neutral"}>{enabled ? "enabled" : "disabled"}</Badge>;
}

