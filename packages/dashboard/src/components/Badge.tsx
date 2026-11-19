import type { ReactNode } from "react";
import type { Source } from "../apiTypes";
import { rankOf, type Rank } from "../rank";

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

const rankTone: Record<Rank, string> = {
  S: "border-accent bg-accent text-accent-ink",
  A: "border-accent text-accent",
  B: "border-line-2 text-fg",
  C: "border-line-2 text-muted",
  D: "border-line text-dim",
};

export function RankBadge({ model }: { model: string | null | undefined }) {
  const rank = rankOf(model);
  const tone = rank === null ? "border-dashed border-line-2 text-muted" : rankTone[rank];
  const name = model ? model : "no model set";
  const title =
    rank === null ? `Unrated: ${name}. Rank is estimated from the model name.` : `${rank}-rank, estimated from the model name: ${name}`;
  return (
    <span
      title={title}
      className={`inline-flex h-5 w-9 shrink-0 items-center justify-center gap-1 border font-display text-2xs leading-none font-bold ${tone}`}
    >
      <span className="sr-only">{rank === null ? "Unrated" : "Rank"}</span>
      <span aria-hidden={rank === null ? "true" : undefined}>{rank ?? "?"}</span>
    </span>
  );
}
