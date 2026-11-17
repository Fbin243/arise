import { Cron } from "croner";
import type { Trigger } from "@arise/core";

export interface ScheduledTrigger {
  key: string;
  repoId: string;
  repoName: string;
  source: string;
  trigger: Trigger;
}

export interface SchedulerOptions {
  list: () => ScheduledTrigger[];
  fire: (t: ScheduledTrigger, at: number) => Promise<void>;
  now?: () => number;
  onError?: (t: ScheduledTrigger, e: unknown) => void;
}

export function cronProblem(pattern: string, timezone?: string): string | null {
  try {
    new Cron(pattern, { paused: true, ...(timezone === undefined ? {} : { timezone }) }).stop();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export function nextRuns(t: Trigger, count: number, from: number): number[] {
  if (t.cron === undefined || cronProblem(t.cron, t.timezone) !== null) return [];
  const job = new Cron(t.cron, { paused: true, ...(t.timezone === undefined ? {} : { timezone: t.timezone }) });
  const runs = job.nextRuns(count, new Date(from)).map((d) => d.getTime());
  job.stop();
  return runs;
}

export function renderPrompt(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k: string) => vars[k] ?? m);
}

export class Scheduler {
  private readonly checked = new Map<string, number>();
  readonly lastRun = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly now: () => number;

  constructor(private readonly o: SchedulerOptions) {
    this.now = o.now ?? Date.now;
  }

  async tick(): Promise<string[]> {
    const now = this.now();
    const fired: string[] = [];
    const live = new Set<string>();
    for (const st of this.o.list()) {
      live.add(st.key);
      const since = this.checked.get(st.key) ?? now;
      this.checked.set(st.key, now);
      const [next] = nextRuns(st.trigger, 1, since);
      if (next === undefined || next > now) continue;
      this.lastRun.set(st.key, now);
      fired.push(st.key);
      try {
        await this.o.fire(st, now);
      } catch (e) {
        this.o.onError?.(st, e);
      }
    }
    for (const key of [...this.checked.keys()]) if (!live.has(key)) this.checked.delete(key);
    return fired;
  }

  start(intervalMs = 15000): void {
    this.stop();
    this.timer = setInterval(() => {
      void this.tick().catch(() => undefined);
    }, intervalMs);
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }
}
