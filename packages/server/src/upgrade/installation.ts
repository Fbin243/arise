import { accessSync, constants, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { z } from "zod";
import { desktopCapability } from "./desktop-capability.js";

export const INSTALL_MARKER = ".arise-install.json";

export type InstallKind = "standalone-binary" | "source" | "desktop-sidecar" | "externally-managed" | "unknown";

export interface ManualGuide {
  title: string;
  steps: string[];
  doc: string;
}

export interface Installation {
  kind: InstallKind;
  applyMechanism: "daemon" | "desktop" | "manual";
  canApply: boolean;
  reason: string;
  destination: string | null;
  manual: ManualGuide | null;
}

export interface InstallProbe {
  runtime: "source" | "compiled";
  execPath: string;
  parentPid: number | undefined;
  homeDir: string;
  platform: string;
  arch: string;
  uid: number | undefined;
  desktopHome?: string;
}

const MarkerSchema = z.strictObject({ schema: z.literal(1), source: z.literal("install.sh"), version: z.string().min(1) });

const MANAGED_PREFIXES = [
  "/usr/",
  "/opt/",
  "/nix/store/",
  "/snap/",
  "/home/linuxbrew/",
  "/var/lib/flatpak/",
  "/Library/",
  "/Applications/",
];
const MANAGED_FRAGMENTS = [".app/Contents/", "/Cellar/", "/AppImage"];

const GUIDES: Record<Exclude<InstallKind, "standalone-binary">, ManualGuide> = {
  source: {
    title: "Upgrade a source checkout",
    steps: ["git pull in the checkout", "bun install", "bun run build", "restart the daemon"],
    doc: "docs/setup.md#from-source",
  },
  "desktop-sidecar": {
    title: "Update the desktop app",
    steps: [
      "Download the official desktop package for your platform from the release page",
      "Quit Arise",
      "Replace the installed app with the new package",
    ],
    doc: "docs/desktop.md",
  },
  "externally-managed": {
    title: "Upgrade through the package manager that installed Arise",
    steps: ["Use the same package manager or installer that installed this binary to upgrade it", "Restart the daemon afterwards"],
    doc: "docs/setup.md#upgrading",
  },
  unknown: {
    title: "Upgrade manually",
    steps: ["Follow the standalone install steps for this machine, then restart the daemon"],
    doc: "docs/setup.md#upgrading",
  },
};

function blocked(kind: Exclude<InstallKind, "standalone-binary">, reason: string, destination: string | null): Installation {
  return {
    kind,
    applyMechanism: kind === "desktop-sidecar" ? "desktop" : "manual",
    canApply: false,
    reason,
    destination,
    manual: GUIDES[kind],
  };
}

function readMarker(dir: string): boolean {
  try {
    return MarkerSchema.safeParse(JSON.parse(readFileSync(join(dir, INSTALL_MARKER), "utf8"))).success;
  } catch {
    return false;
  }
}

function resolved(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

function managed(path: string): boolean {
  return MANAGED_PREFIXES.some((prefix) => path.startsWith(prefix)) || MANAGED_FRAGMENTS.some((fragment) => path.includes(fragment));
}

function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function ownedByUser(path: string, uid: number | undefined): boolean {
  try {
    const owner = statSync(path).uid;
    return uid !== undefined && uid !== 0 && owner === uid;
  } catch {
    return false;
  }
}

function inside(path: string, parent: string): boolean {
  return path === parent || path.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
}

function desktopInstallation(probe: InstallProbe, parentPid: number): Installation {
  const installation = blocked("desktop-sidecar", "desktop-updater-unavailable", probe.execPath);
  if (probe.desktopHome !== undefined && desktopCapability({ ...probe, parentPid }, probe.desktopHome))
    return { ...installation, canApply: true, reason: "desktop-shell", manual: null };
  return installation;
}

export function detectInstallation(probe: InstallProbe): Installation {
  if (probe.runtime === "source") return blocked("source", "source-checkout", null);
  if (probe.parentPid !== undefined) return desktopInstallation(probe, probe.parentPid);
  const real = resolved(probe.execPath);
  if (real === undefined) return blocked("unknown", "executable-missing", probe.execPath);
  if (real !== probe.execPath) return blocked("unknown", "symlinked-executable", real);
  const home = resolved(probe.homeDir) ?? probe.homeDir;
  if (managed(real) && !inside(real, home)) return blocked("externally-managed", "package-manager", real);
  if (!inside(real, home)) return blocked("unknown", "outside-user-home", real);
  if (!ownedByUser(real, probe.uid)) return blocked("unknown", "not-user-owned", real);
  if (!writable(dirname(real))) return blocked("unknown", "not-writable", real);
  if (!readMarker(dirname(real))) return blocked("unknown", "no-install-marker", real);
  if (!["darwin", "linux"].includes(probe.platform) || !["arm64", "x64"].includes(probe.arch)) {
    return blocked("unknown", "unsupported-platform", real);
  }
  return { kind: "standalone-binary", applyMechanism: "daemon", canApply: true, reason: "ok", destination: real, manual: null };
}
