import type { QuestRoute, RouteEntry, RouteTestInput } from "./api";

export interface RouteRow {
  position: number;
  id: string;
  condition: string;
  target: string;
  terminal: boolean;
}

function conditionOf(route: Exclude<RouteEntry, { else: string }>): string {
  const parts = [
    route.match === undefined
      ? ""
      : Object.entries(route.match)
          .map(([key, value]) => `${key}=${String(value)}`)
          .join(" "),
    route.if === undefined ? "" : route.if,
    route.filter === undefined ? "" : `filter ${route.filter}`,
  ].filter((part) => part !== "");
  return parts.length === 0 ? "any request" : parts.join(" · ");
}

function targetOf(route: Exclude<RouteEntry, { else: string }>): string {
  if ("route" in route) return `script ${route.route}`;
  const extra = Object.keys(route.with).length === 0 ? "" : ` ${JSON.stringify(route.with)}`;
  return `${route.pipeline}${extra}`;
}

export function routeRows(routes: RouteEntry[]): RouteRow[] {
  return routes.map((route, position) => {
    if ("else" in route) {
      const deliver = route.else === "reply" ? ` to ${route.deliver.join(", ")}` : "";
      return { position, id: "else", condition: "no earlier route matched", target: `${route.else}${deliver}`, terminal: true };
    }
    return { position, id: route.id ?? String(position), condition: conditionOf(route), target: targetOf(route), terminal: false };
  });
}

export function routedBy(route: QuestRoute): string {
  switch (route.by) {
    case "explicit":
      return `explicit pipeline ${route.rule ?? ""}`.trim();
    case "channel":
      return `channel ${route.rule ?? ""}`.trim();
    case "static":
      return `route ${route.rule ?? ""}`.trim();
    case "script":
      return `route script ${route.rule ?? ""}`.trim();
    case "llm":
      return route.confidence === undefined ? "router" : `router (confidence ${route.confidence.toFixed(2)})`;
  }
}

export interface RouteTestForm {
  text: string;
  source: string;
  channel: string;
  pipeline: string;
  labels: string;
  repo: string | null;
}

export function parseLabels(text: string): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const part of text.split(/[,\n]/)) {
    const at = part.indexOf("=");
    const key = part.slice(0, at).trim();
    if (at > 0 && key !== "") labels[key] = part.slice(at + 1).trim();
  }
  return labels;
}

export function routeTestInput(form: RouteTestForm): RouteTestInput {
  const labels = parseLabels(form.labels);
  return {
    text: form.text.trim(),
    source: form.source.trim() === "" ? "http" : form.source.trim(),
    ...(form.channel.trim() === "" ? {} : { channel: form.channel.trim() }),
    ...(form.pipeline.trim() === "" ? {} : { pipeline: form.pipeline.trim() }),
    ...(form.repo === null ? {} : { repo: form.repo }),
    ...(Object.keys(labels).length === 0 ? {} : { labels }),
  };
}

export function channelRouteSnippet(channel: { id: string; pipeline: string }): string {
  return `- id: ${channel.id}\n  match: { channel: ${channel.id} }\n  pipeline: ${channel.pipeline}\n`;
}
