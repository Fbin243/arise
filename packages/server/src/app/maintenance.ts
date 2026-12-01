import type { Activity } from "../upgrade/inspection.js";

export type Phase = "running" | "draining" | "maintenance";

export interface MaintenancePort {
  pause(): void;
  resume(): void;
  resumeAsync?(): Promise<void>;
  activity(): Activity;
  quiet(graceMs: number): Promise<boolean>;
}

export interface DrainResult {
  drained: boolean;
  activity: Activity;
}

export class MaintenanceGate {
  private current: Phase = "running";
  private holder: string | null = null;
  private resuming: Promise<boolean> | undefined;

  constructor(private readonly port: MaintenancePort) {}

  get phase(): Phase {
    return this.current;
  }

  get operation(): string | null {
    return this.holder;
  }

  get active(): boolean {
    return this.current !== "running";
  }

  activity(): Activity {
    return this.port.activity();
  }

  begin(operation: string): boolean {
    if (this.current !== "running") return false;
    this.current = "draining";
    this.holder = operation;
    this.port.pause();
    return true;
  }

  holdAtBoot(operation: string): void {
    if (this.active && this.holder !== operation) throw new Error("maintenance is already held");
    if (this.active) return;
    this.current = "maintenance";
    this.holder = operation;
    this.port.pause();
  }

  async drain(operation: string, graceMs: number): Promise<DrainResult> {
    if (this.holder !== operation || this.current !== "draining") return { drained: false, activity: this.port.activity() };
    const drained = await this.port.quiet(graceMs);
    const held = this.holder === operation && this.current === "draining";
    if (drained && held) this.current = "maintenance";
    return { drained: drained && held, activity: this.port.activity() };
  }

  release(operation: string): boolean {
    if (this.holder !== operation) return false;
    if (this.resuming !== undefined) return false;
    this.port.resume();
    this.current = "running";
    this.holder = null;
    return true;
  }

  releaseAsync(operation: string): Promise<boolean> {
    if (this.holder !== operation) return Promise.resolve(false);
    if (this.resuming !== undefined) return this.resuming;
    const run = Promise.resolve().then(() => this.resumeHeld(operation));
    this.resuming = run;
    return run;
  }

  private async resumeHeld(operation: string): Promise<boolean> {
    try {
      if (this.port.resumeAsync === undefined) this.port.resume();
      else await this.port.resumeAsync();
      if (this.holder !== operation) return false;
      this.current = "running";
      this.holder = null;
      return true;
    } finally {
      this.resuming = undefined;
    }
  }
}

const OPEN_PATHS = ["/api/upgrade", "/api/stop", "/api/dashboard/"];

export function blockedDuringMaintenance(method: string, path: string): boolean {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  return !OPEN_PATHS.some((prefix) => path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`));
}
