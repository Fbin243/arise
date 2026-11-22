import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { NotifyEvent } from "@arise/sdk/ports";
import type { QuestService } from "../app/quest-service.js";
import { isNotifierDisabled, runNotifier } from "../app/notifier-scripts.js";

export interface DeliverItem {
  area: "cron" | "hooks" | "watch";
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

async function toTarget(engine: QuestService, target: string, item: DeliverItem): Promise<string> {
  if (target === "local") {
    if (engine.home === null) throw new Error("local delivery needs an arise home");
    return `local ${writeLocal(engine.home, item)}`;
  }
  const channel = engine.channels.get(target) ?? engine.modules?.channelOf(target);
  if (channel !== undefined) {
    await channel.send(eventOf(item));
    return target;
  }
  const out = await runNotifier(engine, target, eventOf(item), item.repoId);
  if (out !== null) throw new Error(out);
  return target;
}

async function toResult(engine: QuestService, target: string, item: DeliverItem): Promise<string> {
  if (isNotifierDisabled(engine, target, item.repoId)) return `skipped ${target} (notifier disabled)`;
  try {
    return `delivered ${await toTarget(engine, target, item)}`;
  } catch (e) {
    return `delivery to ${target} failed: ${e instanceof Error ? e.message : String(e)}`;
  }
}

export function deliver(engine: QuestService, targets: string[], item: DeliverItem): Promise<string[]> {
  return Promise.all(targets.map((t) => toResult(engine, t, item)));
}
