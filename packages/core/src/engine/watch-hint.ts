import type { Registry } from "../registry/load.js";
import type { Watcher } from "../registry/schemas.js";

function line(w: Watcher): string {
  const params = w.params.map((p) => `${p.name}${p.required ? "*" : ""}${p.default === undefined ? "" : `=${p.default}`}`).join(" ");
  const about = w.description === "" ? "" : `: ${w.description}`;
  return `- ${w.id}${about} (params: ${params === "" ? "none" : params}; expires after ${String(w.ttlMin)}m)`;
}

export function watchHint(watchers: Registry<Watcher>, questId: string): string {
  const usable = [...watchers.values()].filter((e) => e.enabled).map((e) => e.value);
  if (usable.length === 0) return "";
  return [
    "## Watchers",
    "Watchers are script monitors you can start on demand to follow something outside this run: a merge request, a pipeline, a deploy, pods or logs. Their events come back to this quest as guidance.",
    `Start one right after you create the thing to follow: \`arise watch add <watcher> --param key=value --quest ${questId}\` (or the arise_watch_add tool with quest "${questId}"). Parameters marked * are required. Never watch unrelated resources, and remove a watch when it is no longer needed: \`arise watch rm <id>\`. It also stops when the quest ends.`,
    ...usable.map(line),
  ].join("\n");
}
