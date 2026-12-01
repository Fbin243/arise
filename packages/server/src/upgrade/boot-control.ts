import { timingSafeEqual } from "node:crypto";
import type { BootUpgrade } from "./readiness.js";
import type { Readiness } from "./worker-types.js";

export interface ControlRequest {
  operation: string;
  nonce: string;
}

export interface BootControlDeps {
  boot: BootUpgrade | undefined;
  readiness: () => Readiness;
  activate: () => Promise<void>;
  hold: () => Promise<void>;
  canCommit: () => boolean;
}

function matches(boot: BootUpgrade | undefined, request: ControlRequest): boolean {
  if (boot === undefined || boot.operation !== request.operation) return false;
  const actual = Buffer.from(request.nonce);
  const expected = Buffer.from(boot.nonce);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export class UpgradeBootControl {
  private activation: Promise<void> | undefined;
  private held = false;

  constructor(private readonly d: BootControlDeps) {}

  readiness(): Readiness {
    return this.d.readiness();
  }

  async commit(request: ControlRequest): Promise<boolean> {
    if (!matches(this.d.boot, request) || this.held || !this.d.canCommit()) return false;
    if (this.activation === undefined) this.activation = this.activateOnce();
    await this.activation;
    return true;
  }

  private async activateOnce(): Promise<void> {
    try {
      await this.d.activate();
    } catch (error) {
      this.held = true;
      await this.d.hold();
      throw error;
    }
  }

  async hold(request: ControlRequest): Promise<boolean> {
    if (!matches(this.d.boot, request)) return false;
    this.held = true;
    try {
      await this.activation;
    } catch {
      await this.d.hold();
      return true;
    }
    await this.d.hold();
    return true;
  }
}
