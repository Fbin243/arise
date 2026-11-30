import type { Activity } from "../upgrade/inspection.js";

export type Phase = "running" | "draining" | "maintenance";

export interface MaintenancePort {
  pause(): void;
  resume(): void;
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
    this.current = "maintenance";
    this.holder = operation;
  }

  async drain(operation: string, graceMs: number): Promise<DrainResult> {
    if (this.holder !== operation || this.current !== "draining") return { drained: false, activity: this.port.activity() };
    const drained = await this.port.quiet(graceMs);
    if (drained && this.holder === operation) this.current = "maintenance";
    return { drained, activity: this.port.activity() };
  }

  release(operation: string): boolean {
    if (this.holder !== operation) return false;
    this.current = "running";
    this.holder = null;
    this.port.resume();
    return true;
  }
}

const OPEN_PATHS = ["/api/upgrade", "/api/stop", "/api/dashboard/"];

export function blockedDuringMaintenance(method: string, path: string): boolean {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  return !OPEN_PATHS.some((prefix) => path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`));
}
