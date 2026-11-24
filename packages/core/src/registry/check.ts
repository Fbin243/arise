import type { z } from "zod/v4";
import { issueProblems, templateProblemsOf } from "./diagnose.js";
import { type RegistryKind, type RegistryValues, SCHEMAS, lowerEntry } from "./schemas/kinds.js";
import type { ConfigProblem, YamlSource } from "./yaml-source.js";

export type Checked<T> = { ok: true; value: T } | { ok: false; problems: ConfigProblem[] };

export function checkDoc<S extends z.ZodType>(schema: S, raw: unknown, at: { source: YamlSource }): Checked<z.output<S>> {
  const misplaced = templateProblemsOf(at.source, raw);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: [...issueProblems(at.source, parsed.error.issues), ...misplaced] };
  if (misplaced.length > 0) return { ok: false, problems: misplaced };
  return { ok: true, value: parsed.data };
}

function through<S extends z.ZodType, V>(
  schema: S,
  lower: (doc: z.output<S>, id: string) => V,
): (raw: Record<string, unknown>, id: string, at: { source: YamlSource }) => Checked<V> {
  return (raw, id, at) => {
    const checked = checkDoc(schema, raw, at);
    return checked.ok ? { ok: true, value: lower(checked.value, id) } : checked;
  };
}

const CHECKERS: {
  [K in RegistryKind]: (raw: Record<string, unknown>, id: string, at: { source: YamlSource }) => Checked<RegistryValues[K]>;
} = {
  agents: through(SCHEMAS.agents, (doc, id) => lowerEntry("agents", doc, id)),
  skills: through(SCHEMAS.skills, (doc, id) => lowerEntry("skills", doc, id)),
  tools: through(SCHEMAS.tools, (doc, id) => lowerEntry("tools", doc, id)),
  mcps: through(SCHEMAS.mcps, (doc, id) => lowerEntry("mcps", doc, id)),
  pipelines: through(SCHEMAS.pipelines, (doc, id) => lowerEntry("pipelines", doc, id)),
  cron: through(SCHEMAS.cron, (doc, id) => lowerEntry("cron", doc, id)),
  webhooks: through(SCHEMAS.webhooks, (doc, id) => lowerEntry("webhooks", doc, id)),
  notifiers: through(SCHEMAS.notifiers, (doc, id) => lowerEntry("notifiers", doc, id)),
  channels: through(SCHEMAS.channels, (doc, id) => lowerEntry("channels", doc, id)),
  runtimes: through(SCHEMAS.runtimes, (doc, id) => lowerEntry("runtimes", doc, id)),
  triggers: through(SCHEMAS.triggers, (doc, id) => lowerEntry("triggers", doc, id)),
  watchers: through(SCHEMAS.watchers, (doc, id) => lowerEntry("watchers", doc, id)),
};

export function checkEntry<K extends RegistryKind>(
  kind: K,
  raw: Record<string, unknown>,
  id: string,
  at: { source: YamlSource },
): Checked<RegistryValues[K]> {
  return CHECKERS[kind](raw, id, at);
}
