import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { NotifyEvent } from "@arise/core";
import type { Engine } from "./engine.js";
import { runNotifier } from "./notifier-scripts.js";

export interface DeliverItem {
  area: "cron" | "hooks";
  source: string;
  title: string;
  text: string;
  repoId?: string;
}

function stamp(at: number): string {
  return new Date(at).toISOString().replaceAll(":", "-");
}

export function writeLocal(home: string, item: DeliverItem, at = Date.now()): string {
  const dir = join(home, item.area, "output", item.source);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${stamp(at)}.md`);
  appendFileSync(file, `# ${item.title}\n\n${item.text}\n`);
  return file;
}

function eventOf(item: DeliverItem): NotifyEvent {
  return { questId: `${item.area}:${item.source}`, kind: "info", title: item.title, text: item.text };
}

async function toTarget(engine: Engine, target: string, item: DeliverItem): Promise<string> {
  if (target === "local") {
    if (engine.home === null) throw new Error("local delivery needs an arise home");
    return `local ${writeLocal(engine.home, item)}`;
  }
  if (target === "telegram") {
    const notifier = engine.integrations?.notifierOf("telegram");
    if (notifier === undefined) throw new Error("telegram is not running");
    await notifier.notify(eventOf(item));
    return "telegram";
  }
  const out = await runNotifier(engine, target, eventOf(item), item.repoId);
  if (out !== null) throw new Error(out);
  return target;
}

export async function deliver(engine: Engine, targets: string[], item: DeliverItem): Promise<string[]> {
  const results = await Promise.all(
    targets.map((t) =>
      toTarget(engine, t, item).then(
        (ok) => `delivered ${ok}`,
        (e: unknown) => `delivery to ${t} failed: ${e instanceof Error ? e.message : String(e)}`,
      ),
    ),
  );
  return results;
}
