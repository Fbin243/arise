import type { QuestStep } from "../apiTypes";
import { Badge, type BadgeTone } from "../components/Badge";
import { sectionTitle, timelineItem } from "../ui";

const tone: Record<QuestStep["status"], BadgeTone> = {
  pending: "neutral",
  running: "accent",
  success: "ok",
  fail: "bad",
  changes: "warn",
  wait: "warn",
  halted: "bad",
};

const dot: Record<QuestStep["status"], string> = {
  pending: "before:bg-line-2",
  running: "before:animate-pulse before:bg-accent",
  success: "before:bg-ok",
  fail: "before:bg-bad",
  changes: "before:bg-warn",
  wait: "before:bg-warn",
  halted: "before:bg-bad",
};

export function StepsTimeline({ steps }: { steps: QuestStep[] }) {
  if (steps.length === 0) return null;
  return (
    <>
      <h3 className={sectionTitle}>Steps</h3>
      <ol className="m-0 list-none p-0">
        {steps.map((s) => (
          <li key={s.id} className={`${timelineItem} ${dot[s.status]}`}>
            <div className="flex flex-wrap items-center gap-2 text-md">
              <span className="font-medium">{s.id}</span>
              <Badge tone={tone[s.status]}>{s.status}</Badge>
              {s.kind && <span className="font-mono text-2xs text-muted">{s.kind}</span>}
              {s.bot && <Badge tone="accent">{s.bot}</Badge>}
              {s.attempts > 1 && <span className="text-2xs text-muted">attempt {s.attempts}</span>}
            </div>
            {s.needs.length > 0 && <div className="font-mono text-2xs text-dim">after {s.needs.join(", ")}</div>}
            {s.detail && <div className="mt-1 text-xs wrap-anywhere whitespace-pre-wrap text-muted">{s.detail}</div>}
          </li>
        ))}
      </ol>
    </>
  );
}
