import { ignoreFailure } from "@arise/sdk/ports";
import type { RecoveryService } from "../app/recovery-service.js";

const MINUTE = 60_000;

export class Watchdog {
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly recovery: RecoveryService,
    private readonly everyMin: () => number,
    private readonly onError: (message: string) => void,
  ) {}

  start(): void {
    this.stop();
    this.timer = setInterval(() => {
      void ignoreFailure(this.recovery.scan(), this.onError);
    }, Math.max(1, this.everyMin()) * MINUTE);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }
}
