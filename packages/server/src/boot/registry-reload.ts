import type pino from "pino";
import type { QuestService } from "../app/quest-service.js";
import { RegistryWatch } from "./registry-watch.js";

type ReloadOptions = Pick<ConstructorParameters<typeof RegistryWatch>[0], "ready" | "watch">;

export function startRegistryReload(
  home: string,
  service: QuestService,
  log: Pick<pino.Logger, "info" | "warn">,
  options: ReloadOptions = {},
): RegistryWatch | undefined {
  if (!service.config.baseConfig.registry.autoReload) return undefined;
  return new RegistryWatch({
    home,
    ...options,
    ready: () => options.ready?.() !== false && !service.maintenance.active,
    reload(files) {
      const { applied, problems } = service.reloadAll({ atomic: true });
      const payload = { source: "disk", files, applied, problems };
      log[problems.length > 0 ? "warn" : "info"]({ ...payload, problemCount: problems.length }, "automatic registry reload");
      if (!applied) log.warn(payload, "automatic registry reload rejected; fix the listed problems and save again");
      service.bus.emit("arise.config.reloaded", payload, { source: "disk" });
    },
    report(path, error) {
      log.warn({ path, err: error instanceof Error ? error.message : String(error) }, "automatic registry reload failed");
    },
  });
}
