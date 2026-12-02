import { accessSync, closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

const schema = z.strictObject({
  protocol: z.literal(1),
  shellPid: z.number().int().min(2),
  app: z.string(),
  install: z.literal(true),
  shellVersion: z.string().min(1),
});

export function desktopCapability(
  probe: { platform: string; parentPid: number; execPath: string; uid: number | undefined },
  home: string,
): boolean {
  if (probe.platform !== "darwin" || probe.uid === undefined || probe.uid === 0) return false;
  try {
    const fd = openSync(join(home, "state/desktop-updater.json"), constants.O_RDONLY | constants.O_NOFOLLOW);
    let marker: z.infer<typeof schema>;
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.uid !== probe.uid || (stat.mode & 0o077) !== 0 || stat.size > 4096) return false;
      marker = schema.parse(JSON.parse(readFileSync(fd, "utf8")));
    } finally {
      closeSync(fd);
    }
    const executable = realpathSync(probe.execPath);
    const app = realpathSync(marker.app);
    if (marker.shellPid !== probe.parentPid || !app.endsWith(".app") || executable !== join(app, "Contents/MacOS/arise")) return false;
    if (statSync(app).uid !== probe.uid || !statSync(join(app, "Contents/MacOS/arise-desktop")).isFile()) return false;
    process.kill(probe.parentPid, 0);
    accessSync(dirname(app), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
