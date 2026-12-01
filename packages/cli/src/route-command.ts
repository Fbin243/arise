import { defineCommand } from "citty";
import type { AriseApi, RoutePreviewView } from "./api.js";
import { flagValues } from "./script-command.js";
import { routeExtraCommands } from "./surface-extras-command.js";

export function parseLabelFlags(values: string[]): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const part of values.flatMap((value) => value.split(","))) {
    const at = part.indexOf("=");
    if (at < 1) throw new Error(`--label expects key=value, got "${part}"`);
    labels[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return labels;
}

export function formatRoutePreview(view: RoutePreviewView): string {
  if (!view.ok) {
    const lines = [`rejected: ${view.rejected}`];
    if (view.action === "reply") lines.push(`would reply to: ${view.deliver.join(", ")}`);
    return [...lines, ...view.problems.map((problem) => `problem: ${problem}`)].join("\n");
  }
  const lines = [`pipeline: ${view.pipeline}`, `route: ${view.route.by} ${view.route.rule}`, `reason: ${view.reason}`];
  if (Object.keys(view.with).length > 0) lines.push(`with: ${JSON.stringify(view.with)}`);
  if (view.router !== null) lines.push(`router: would ask the router to pick from ${view.router.pipelines.join(", ")}`);
  return [...lines, ...view.problems.map((problem) => `problem: ${problem}`)].join("\n");
}

export function routeCommand(client: AriseApi, defaultRepo: () => string | undefined) {
  const test = defineCommand({
    meta: { name: "test", description: "Show which route a request would take, without starting a quest" },
    args: {
      text: { type: "positional", required: true, description: "request text" },
      source: { type: "string", description: "request source (default: cli)", default: "cli" },
      channel: { type: "string", description: "channel the request arrives on" },
      repo: { type: "string", alias: "r", description: "repo name or path (default: the current git repository)" },
      label: { type: "string", alias: "l", description: "labels as key=value[,key=value]; repeatable" },
      pipeline: { type: "string", alias: "p", description: "explicit pipeline, which skips routing" },
      json: { type: "boolean", description: "print the resolution as JSON" },
    },
    async run({ args }) {
      const labels = parseLabelFlags(flagValues(args.label));
      const repo = typeof args.repo === "string" ? args.repo : defaultRepo();
      const view = await client.routeTest({
        text: args.text,
        source: args.source,
        ...(typeof args.channel === "string" ? { channel: args.channel } : {}),
        ...(repo === undefined ? {} : { repo }),
        ...(typeof args.pipeline === "string" ? { pipeline: args.pipeline } : {}),
        ...(Object.keys(labels).length === 0 ? {} : { labels }),
      });
      console.log(args.json === true ? JSON.stringify(view, null, 2) : formatRoutePreview(view));
      if (!view.ok) process.exitCode = 1;
    },
  });
  return defineCommand({
    meta: { name: "route", description: "Inspect request routing" },
    subCommands: { test, ...routeExtraCommands(client) },
  });
}
