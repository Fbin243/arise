import type { QueryKey } from "@tanstack/react-query";
import { isRecord } from "./json";

type Match = (key: QueryKey) => boolean;

const questFamilies = ["quests", "quest", "timeline", "transcript", "watches"];
const questDataEntities = new Set(["quest_facts", "quest_steps", "step_outputs", "step_state", "runtime_forms"]);

export function fallbackKey(key: QueryKey): boolean {
  switch (key[0]) {
    case "registry": return key[1] === "list" || key[1] === "get";
    case "packs": return key[1] !== "outdated";
    case "config": return key[1] === "value";
    case "integrations": case "cron": case "guardrail": case "guardrails":
    case "watchers": case "routes": case "compiled-triggers": return true;
    case "webhooks": return key.length === 1;
    default: return false;
  }
}

export function reconcileKey(key: QueryKey): boolean {
  return fallbackKey(key) || questFamilies.some((family) => family === key[0]);
}

export function questKey(key: QueryKey): boolean {
  return key[0] === "quests" || key[0] === "quest" || key[0] === "timeline" || key[0] === "transcript";
}

function scopeMatches(repo: unknown, keyRepo: unknown): boolean {
  return typeof repo !== "string" || repo === keyRepo;
}

function registryMatches(key: QueryKey, change: Record<string, unknown>): boolean {
  const { kind, entity_id: id, repoId } = change;
  if (key[0] !== "registry" || !fallbackKey(key) || (typeof kind === "string" && kind !== key[2])) return false;
  if (key[1] === "list") return scopeMatches(repoId, key[3]);
  return scopeMatches(repoId, key[4]) && (typeof id !== "string" || id === "" || id === key[3]);
}

function configMatches(key: QueryKey, change: Record<string, unknown>): boolean {
  if (key[0] === "config" && fallbackKey(key)) {
    if (typeof change["repoId"] === "string" && key[2] !== "project") return false;
    return scopeMatches(change["repoId"], key[3]);
  }
  if (change["applied"] === false) return false;
  if (key[0] === "registry") return registryMatches(key, { repoId: change["repoId"] });
  return derivedMatches(key, change["repoId"]);
}

function derivedMatches(key: QueryKey, repo: unknown): boolean {
  if (key[0] === "compiled-triggers") return true;
  if (key[0] === "routes" || key[0] === "guardrails") return scopeMatches(repo, key[1]);
  if (key[0] === "guardrail") return scopeMatches(repo, key[2]);
  return key[0] === "cron" || key[0] === "watchers" || (key[0] === "webhooks" && key.length === 1);
}

function registryDependents(key: QueryKey, change: Record<string, unknown>): boolean {
  if (change["applied"] === false) return false;
  const repo = change["repoId"];
  const id = change["entity_id"];
  switch (change["kind"]) {
    case "guardrails":
      if (key[0] === "guardrail") return scopeMatches(repo, key[2]) && (typeof id !== "string" || id === "" || key[1] === id);
      return key[0] === "guardrails" && scopeMatches(repo, key[1]);
    case "watchers": return key[0] === "watchers" || (key[0] === "cron" && key.length === 1);
    case "webhooks": return (key[0] === "webhooks" && key.length === 1) || key[0] === "compiled-triggers";
    case "cron": case "triggers": return key[0] === "compiled-triggers";
    case "pipelines": return key[0] === "compiled-triggers" || (key[0] === "routes" && scopeMatches(repo, key[1]));
    case "actions": case "events":
      return (key[0] === "cron" || key[0] === "webhooks" || key[0] === "compiled-triggers") &&
        fallbackKey(key) && derivedMatches(key, repo);
    default: return typeof change["kind"] !== "string" && derivedMatches(key, repo);
  }
}

function cronMatches(key: QueryKey, job: unknown): boolean {
  return key[0] === "cron" && (key.length === 1 || (key[1] === "runs" && (typeof job !== "string" || job === "" || job === key[2])));
}

function cronKey(change: Record<string, unknown>): string | undefined {
  const { repoId, entity_id: id } = change;
  if (typeof id !== "string" || id === "") return undefined;
  if (typeof repoId === "string") return `${repoId}:${id}`;
  return repoId === null ? id : undefined;
}

function questMatcher(entity: unknown, change: Record<string, unknown>): Match | undefined {
  const questData = typeof entity === "string" && questDataEntities.has(entity);
  const owner = change["questId"] ?? (entity === "quests" || questData ? change["entity_id"] : null);
  const matchesOwner = (key: QueryKey) => typeof owner !== "string" || owner === "" || key[1] === owner;
  if (questData) return (key) => key[0] === "quests" || (key[0] === "quest" && matchesOwner(key));
  if (entity === "costs") return (key) => key[0] === "quests" || ((key[0] === "quest" || key[0] === "timeline") && matchesOwner(key));
  if (typeof owner === "string" || entity === "quests" || entity === "quest_events" || entity === "step_transitions") {
    return (key) => key[0] === "quests" ||
      ((key[0] === "quest" || key[0] === "timeline" || key[0] === "transcript") && matchesOwner(key));
  }
  return undefined;
}

function matchChange(change: Record<string, unknown>): Match {
  const entity = change["entity"];
  const quest = questMatcher(entity, change);
  if (quest !== undefined) return quest;
  switch (entity) {
    case "registry": return (key) => registryMatches(key, change) || registryDependents(key, change);
    case "config": return (key) => configMatches(key, change);
    case "extensions": return (key) => (key[0] === "integrations" || key[0] === "packs") &&
      fallbackKey(key) && scopeMatches(change["repoId"], key[1]);
    case "cron": return (key) => key[0] === "compiled-triggers" || cronMatches(key, cronKey(change));
    case "cron_runs": return (key) => {
      const job = change["jobKey"];
      if (typeof job === "string" && job.startsWith("watch:")) {
        return (key[0] === "cron" && key.length === 1) || (key[0] === "watches" && (key.length === 1 || key[2] === job.slice(6)));
      }
      return cronMatches(key, job);
    };
    case "watch_instances": return (key) => key[0] === "watches" || (key[0] === "cron" && key.length === 1);
    case "watch_runs": return (key) => key[0] === "watches";
    default: return () => false;
  }
}

export function changeMatcher(data: string): Match {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return reconcileKey;
  }
  if (!Array.isArray(parsed) || !parsed.every((change) => isRecord(change) && typeof change["entity"] === "string")) return reconcileKey;
  const matches = parsed.filter(isRecord).map(matchChange);
  return (key) => matches.some((match) => match(key));
}
