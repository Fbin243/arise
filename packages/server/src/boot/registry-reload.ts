import { join } from "node:path";
import type pino from "pino";
import type { QuestService } from "../app/quest-service.js";
import type { ChangeBroadcaster, FilesystemNotice } from "../infra/cdc.js";
import { type DiskChange, entryOf } from "./registry-inputs.js";
import { RegistryWatch } from "./registry-watch.js";

type ReloadOptions = Pick<ConstructorParameters<typeof RegistryWatch>[0], "ready" | "watch"> & { cdc?: ChangeBroadcaster };

function notices({ path, repoId }: DiskChange, applied: boolean): FilesystemNotice[] {
  const scope = { repoId, applied };
  if (path === "config.yaml")
    return [
      { ...scope, entity: "config", entity_id: "" },
      { ...scope, entity: "extensions", entity_id: "" },
    ];
  if (affectsIntegrations({ path, repoId })) {
    const extensions: FilesystemNotice = { ...scope, entity: "extensions", entity_id: "" };
    return applied
      ? [extensions, { ...scope, entity: "registry", entity_id: "" }, { ...scope, entity: "cron", entity_id: "" }]
      : [extensions];
  }
  const { kind, id } = entryOf(path);
  const registry: FilesystemNotice = { ...scope, entity: "registry", entity_id: id, kind };
  return kind === "cron" && applied ? [registry, { ...scope, entity: "cron", entity_id: id }] : [registry];
}

function distinctNotices(noticesToPublish: FilesystemNotice[]): FilesystemNotice[] {
  const unique = new Map<string, FilesystemNotice>();
  for (const notice of noticesToPublish) {
    unique.set(JSON.stringify([notice.repoId, notice.entity, notice.kind, notice.entity_id]), notice);
  }
  return [...unique.values()];
}

function remember(deferred: Map<string, Map<string, DiskChange>>, change: DiskChange): void {
  const { repoId, path } = change;
  const { kind } = entryOf(path);
  const key = JSON.stringify([repoId, kind]);
  const entries = deferred.get(key) ?? new Map();
  deferred.set(key, entries);
  if (entries.has(kind)) return;
  if (entries.size >= 128) {
    entries.clear();
    entries.set(kind, { repoId, path: kind });
  } else entries.set(path, change);
}

function affectsIntegrations({ path }: DiskChange): boolean {
  return path === "config.yaml" || path === "packs.lock" || path === "packs" || path.startsWith("packs/");
}

async function reconcileIntegrations(service: QuestService, problems: string[]): Promise<void> {
  try {
    await service.reconcileIntegrations();
  } catch (error) {
    problems.push(`reconciling integrations: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function retryPaths(deferred: Map<string, Map<string, DiskChange>>, changes: DiskChange[], applied: boolean): DiskChange[] {
  for (const change of changes) remember(deferred, change);
  if (!applied) return changes;
  const published = [...deferred.values()].flatMap((entries) => [...entries.values()]);
  deferred.clear();
  return published;
}

export function startRegistryReload(
  home: string,
  service: QuestService,
  log: Pick<pino.Logger, "info" | "warn">,
  options: ReloadOptions = {},
): RegistryWatch | undefined {
  if (!service.config.baseConfig.registry.autoReload) return undefined;
  const deferred = new Map<string, Map<string, DiskChange>>();
  const watch = new RegistryWatch({
    home,
    ...options,
    ready: () => options.ready?.() !== false && !service.maintenance.active,
    async reload(changes) {
      const { applied, problems } = service.reloadAll({ atomic: true });
      const published = retryPaths(deferred, changes, applied);
      if (applied && published.some(affectsIntegrations)) await reconcileIntegrations(service, problems);
      if (watch.stopped) return;
      options.cdc?.publishFilesystem(distinctNotices(published.flatMap((change) => notices(change, applied))));
      const files = changes.map(({ repoId, path }) => (repoId === null ? path : `${repoId}/.arise/${path}`));
      const payload = { source: "disk", files, applied, problems };
      log[problems.length > 0 ? "warn" : "info"]({ ...payload, problemCount: problems.length }, "automatic registry reload");
      if (!applied) log.warn(payload, "automatic registry reload rejected; fix the listed problems and save again");
      service.bus.emit("arise.config.reloaded", payload, { source: "disk" });
    },
    report(path, error) {
      log.warn({ path, err: error instanceof Error ? error.message : String(error) }, "automatic registry reload failed");
    },
  });
  for (const repo of service.store.repos.all()) watch.addScope(join(repo.path, ".arise"), repo.id);
  const add = (repo: { path: string; id: string }) => watch.addScope(join(repo.path, ".arise"), repo.id);
  for (const repo of service.config.repos.values()) add(repo);
  watch.onStop(service.config.onRepoRegistered(add));
  return watch;
}
