import {
  normalizeAction,
  normalizeAgent,
  normalizeChannel,
  normalizeCron,
  normalizeGuardrail,
  normalizeTrigger,
  normalizeWatcher,
  normalizeWebhook,
} from "./normalize-automation.js";
import { normalizePipeline } from "./normalize-pipeline.js";
import { MIGRATE_HINT, type Normalized, type Raw, isRaw, omit, renameKeys } from "./normalize-support.js";

const LEGACY_MODULE_KEYS = ["integrations", "extensions"];

function mergeModules(sections: unknown[]): Raw {
  const merged: Raw = {};
  for (const section of sections) {
    if (!isRaw(section)) continue;
    for (const [id, cfg] of Object.entries(section)) {
      const prev = merged[id];
      merged[id] = isRaw(cfg) && isRaw(prev) ? { ...prev, ...cfg } : cfg;
    }
  }
  return merged;
}

function normalizeModules(raw: Raw, notes: string[]): Raw {
  const legacy = LEGACY_MODULE_KEYS.filter((key) => isRaw(raw[key]));
  if (legacy.length === 0) return raw;
  for (const key of legacy) notes.push(`${key}: is deprecated, use modules (${MIGRATE_HINT})`);
  const modules = mergeModules([...legacy.map((key) => raw[key]), raw["modules"]]);
  return { ...omit(raw, [...legacy, "modules"]), modules };
}

function normalizeWorkspace(raw: Raw, notes: string[]): Raw {
  const workspace = raw["workspace"];
  if (!isRaw(workspace) || !("baseBranch" in workspace)) return raw;
  return { ...raw, workspace: renameKeys(workspace, { baseBranch: "base" }, "workspace", notes) };
}

function normalizeOverrides(raw: Raw, notes: string[]): Raw {
  const agents = raw["agents"];
  if (!isRaw(agents)) return raw;
  const next = Object.fromEntries(
    Object.entries(agents).map(([id, over]) => {
      if (!isRaw(over) || !("access" in over)) return [id, over];
      const folded = normalizeAgent(over);
      notes.push(...folded.notes.map((note) => `agents.${id}: ${note}`));
      return [id, folded.raw];
    }),
  );
  return { ...raw, agents: next };
}

export function normalizeConfig(raw: Raw): Normalized {
  const notes: string[] = [];
  return { raw: normalizeOverrides(normalizeWorkspace(normalizeModules(raw, notes), notes), notes), notes };
}

export function normalizeEntry(kind: string, raw: Raw): Normalized {
  switch (kind) {
    case "agents":
      return normalizeAgent(raw);
    case "pipelines":
      return normalizePipeline(raw);
    case "cron":
      return normalizeCron(raw);
    case "webhooks":
      return normalizeWebhook(raw);
    case "triggers":
      return normalizeTrigger(raw);
    case "channels":
    case "notifiers":
      return normalizeChannel(raw);
    case "guardrails":
      return normalizeGuardrail(raw);
    case "actions":
      return normalizeAction(raw);
    case "watchers":
      return normalizeWatcher(raw);
    default:
      return { raw, notes: [] };
  }
}
