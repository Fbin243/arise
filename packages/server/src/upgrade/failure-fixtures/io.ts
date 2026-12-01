import { fsyncSync, renameSync } from "node:fs";
import { relative } from "node:path";
import type { DurabilityDeps } from "../fsio.js";

export class FailureIo {
  readonly trace: string[] = [];
  readonly deps: DurabilityDeps;

  constructor(
    root: string,
    readonly fault = -1,
    readonly order: "before" | "after" = "before",
  ) {
    this.deps = {
      sync: (fd, path) => this.run(`sync:${relative(root, path)}`, () => fsyncSync(fd)),
      rename: (from, to) => this.run(`rename:${relative(root, from)}=>${relative(root, to)}`, () => renameSync(from, to)),
    };
  }

  private run(event: string, work: () => void): void {
    const index = this.trace.length;
    this.trace.push(event);
    if (index === this.fault && this.order === "before") throw new Error(`injected before ${event}`);
    work();
    if (index === this.fault && this.order === "after") throw new Error(`injected after ${event}`);
  }
}
