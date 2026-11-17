import type { QuestStep } from "../apiTypes";
import { Badge, type BadgeTone } from "../components/Badge";
import { sectionTitle } from "../ui";

const tone: Record<QuestStep["status"], BadgeTone> = {
  pending: "neutral",
  running: "accent",
  success: "ok",
  fail: "bad",
  changes: "warn",
  wait: "info",
  halted: "bad",
};

const dot: Record<QuestStep["status"], string> = {
  pending: "before:bg-line-2",
  running: "before:animate-glow before:bg-accent",
  success: "before:bg-ok",
  fail: "before:bg-bad",
  changes: "before:bg-warn",
  wait: "before:bg-accent-2",
  halted: "before:bg-bad",
};

export function StepsTimeline({ steps }: { steps: QuestStep[] }) {
  if (steps.length === 0) return null;
  return (
    <>
      <h3 className={sectionTitle}>Steps</h3>
      <ol className="m-0 list-none p-0">
        {steps.map((s) => (
          <li
            key={s.id}
            className={`relative ml-1 border-l-2 border-line pb-3 pl-4.5 before:absolute before:top-1 before:-left-1.5 before:size-2.5 before:rounded-full before:border-2 before:border-bg-2 ${dot[s.status]}`}
          >
            <div className="flex flex-wrap items-center gap-2 text-md">
              <b>{s.id}</b>
              <Badge tone={tone[s.status]}>{s.status}</Badge>
              {s.kind && <span className="font-mono text-2xs text-muted">{s.kind}</span>}
              {s.bot && <Badge tone="accent">{s.bot}</Badge>}
              {s.attempts > 1 && <span className="text-2xs text-muted">attempt {s.attempts}</span>}
            </div>
            {s.needs.length > 0 && <div className="text-2xs text-dim">after {s.needs.join(", ")}</div>}
            {s.detail && <div className="mt-1 text-xs wrap-anywhere whitespace-pre-wrap text-muted">{s.detail}</div>}
          </li>
        ))}
      </ol>
    </>
  );
}
