import { mkdir, rm } from "node:fs/promises";
import type { WorkdirPort } from "@arise/core";

export function createScratchDirs(evictLocation?: (directory: string) => Promise<unknown>): WorkdirPort {
  return {
    async ensure(dir) {
      await mkdir(dir, { recursive: true });
    },
    async remove(dir) {
      await rm(dir, { recursive: true, force: true });
      await evictLocation?.(dir);
    },
  };
}
