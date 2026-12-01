import type { BootUpgrade } from "../upgrade/readiness.js";
import type { QuestService } from "../app/quest-service.js";

interface WatchdogPort {
  start(): void;
  stop(): void;
}

export function producerControl(d: { service: QuestService; watchdog: WatchdogPort; boot: BootUpgrade | undefined }) {
  let activation: Promise<void> | undefined;
  const start = async () => {
    if (d.boot !== undefined) {
      if (!(await d.service.maintenance.releaseAsync(d.boot.operation))) throw new Error("upgrade maintenance ownership was lost");
      await d.service.recover();
      d.watchdog.start();
      return;
    }
    await d.service.reconcileIntegrations();
    await d.service.recover();
    d.service.automation.cron.start();
    d.service.automation.watches.start();
    d.service.automation.startTimers();
    d.watchdog.start();
  };
  return {
    activate: () => {
      activation ??= start();
      return activation;
    },
    hold: async () => {
      d.watchdog.stop();
      if (d.boot === undefined) throw new Error("no upgrade owns this daemon");
      d.service.maintenance.holdAtBoot(d.boot.operation);
      if (!(await d.service.automation.quiet(10_000))) throw new Error("maintenance drain did not finish");
    },
  };
}
