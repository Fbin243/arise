import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export function seedDcp(root: string): void {
  const source = dirname(dirname(fileURLToPath(import.meta.resolve("@tarquinen/opencode-dcp"))));
  const manifest = z
    .object({ name: z.literal("@tarquinen/opencode-dcp"), version: z.literal("3.2.1") })
    .parse(JSON.parse(readFileSync(join(source, "package.json"), "utf8")));
  const directory = join(root, "cache", "opencode", "npm", `${manifest.name}@${manifest.version}`, "0", "node_modules", manifest.name);
  mkdirSync(dirname(directory), { recursive: true });
  if (existsSync(directory)) {
    if (realpathSync(directory) !== realpathSync(source)) throw new Error("DCP fixture cache points at an unexpected package");
    return;
  }
  symlinkSync(source, directory, "dir");
}
