import type { ActivityLine } from "@arise/sdk/ports";

const LIMIT = 200;

export class ActivityHub {
  private readonly lines = new Map<string, ActivityLine[]>();
  private readonly listeners = new Set<(line: ActivityLine) => void>();

  push(line: ActivityLine): void {
    const list = this.lines.get(line.questId) ?? [];
    list.push(line);
    if (list.length > LIMIT) list.shift();
    this.lines.set(line.questId, list);
    for (const l of this.listeners) l(line);
  }

  recent(questId: string, limit: number): ActivityLine[] {
    return (this.lines.get(questId) ?? []).slice(-limit);
  }

  subscribe(listener: (line: ActivityLine) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
