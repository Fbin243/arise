import type { AriseConfig } from "../registry/schemas/config.js";
import type { Registries } from "../registry/load.js";
import type { Route } from "../registry/schemas/route.js";

export interface RouteTable {
  routes: Route[];
  channels: ReadonlyMap<string, string>;
  pipelines: { has(name: string): boolean };
  choices: string[];
}

export function routeTable(config: Pick<AriseConfig, "routes">, registries: Registries): RouteTable {
  return {
    routes: config.routes,
    channels: new Map(
      [...registries.channels.values()]
        .filter((entry) => entry.enabled && entry.value.pipeline !== undefined)
        .map((entry) => [entry.id, entry.value.pipeline ?? ""]),
    ),
    pipelines: { has: (name) => registries.pipelines.get(name)?.enabled === true },
    choices: [...new Set([...registries.pipelines.values()].filter((entry) => entry.enabled).map((entry) => entry.id))].sort(),
  };
}

export function routeTableProblems(table: RouteTable): string[] {
  const problems: string[] = [];
  for (const [channel, pipeline] of table.channels) {
    if (!table.pipelines.has(pipeline)) problems.push(`channel ${channel}: unknown or disabled pipeline "${pipeline}"`);
  }
  table.routes.forEach((route, index) => {
    if ("pipeline" in route && !table.pipelines.has(route.pipeline))
      problems.push(`route ${route.id ?? index}: unknown or disabled pipeline "${route.pipeline}"`);
  });
  return problems;
}

export function routeTableWarnings(table: RouteTable): string[] {
  const shorthand = [...table.channels.keys()].map(
    (channel) =>
      `channel ${channel}: "pipeline" shorthand is deprecated; add a route { id: ${channel}, match: { channel: ${channel} }, pipeline: <pipeline> } at the top of routes`,
  );
  const long = table.routes.flatMap((route, index) =>
    "if" in route && route.if !== undefined && route.if.length > 120
      ? [`route ${route.id ?? index}: long if expression; use a script`]
      : [],
  );
  return [...shorthand, ...long];
}
