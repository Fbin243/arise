export interface DesktopBridge {
  protocol: 1;
  status(): Promise<unknown>;
  review(tag?: string): Promise<unknown>;
  download(reviewId: string): Promise<unknown>;
  cancel(): Promise<unknown>;
  install(reviewId: string, confirmed: boolean): Promise<unknown>;
}

interface DesktopReview {
  id: string;
  version: string;
  notes: string;
  publishedAt: string;
  package: { size: number; buildId: string; sha256: string };
}

export interface DesktopSnapshot {
  protocol: 1;
  shellVersion: string;
  target: string | null;
  canReview: boolean;
  canDownload: boolean;
  canInstall: boolean;
  blocker: string;
  phase: "idle" | "reviewing" | "current" | "available" | "downloading" | "downloaded" | "installing" | "committed" | "rolled-back" | "recovery-required" | "cancelled" | "error";
  review: DesktopReview | null;
  downloaded: number;
  error: string | null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function bridge(value: unknown): value is DesktopBridge {
  return record(value) && value["protocol"] === 1 && typeof value["status"] === "function" &&
    typeof value["review"] === "function" && typeof value["download"] === "function" && typeof value["cancel"] === "function" && typeof value["install"] === "function";
}

export function desktopBridge(): DesktopBridge | null {
  const value: unknown = Reflect.get(window, "__ARISE_UPDATER__");
  return bridge(value) ? value : null;
}

function text(value: unknown): string {
  if (typeof value !== "string" || value.length > 1024 * 1024) throw new Error("Invalid native updater text");
  return value;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid native updater count");
  return value;
}

function parseReview(value: unknown): DesktopReview | null {
  if (value === null) return null;
  if (!record(value) || !record(value["package"])) throw new Error("Invalid native updater review");
  const pkg = value["package"];
  return {
    id: text(value["id"]), version: text(value["version"]), notes: text(value["notes"]), publishedAt: text(value["publishedAt"]),
    package: { size: count(pkg["size"]), buildId: text(pkg["buildId"]), sha256: text(pkg["sha256"]) },
  };
}

function phase(value: unknown): DesktopSnapshot["phase"] {
  switch (value) {
    case "idle": case "reviewing": case "current": case "available": case "downloading": case "downloaded": case "installing": case "committed": case "rolled-back": case "recovery-required": case "cancelled": case "error":
      return value;
    default:
      throw new Error("Unsupported native updater state");
  }
}

export function desktopSnapshot(value: unknown): DesktopSnapshot {
  if (!record(value) || value["protocol"] !== 1 || typeof value["canInstall"] !== "boolean" ||
    typeof value["canReview"] !== "boolean" || typeof value["canDownload"] !== "boolean") {
    throw new Error("Unsupported native updater capability; reconnect to a compatible shell");
  }
  const review = parseReview(value["review"]);
  const downloaded = count(value["downloaded"]);
  if (value["canInstall"] && value["target"] !== "darwin-aarch64") throw new Error("Unsupported native installation target");
  if (review !== null && downloaded > review.package.size) throw new Error("Native download exceeds the reviewed package size");
  return {
    protocol: 1, shellVersion: text(value["shellVersion"]), target: value["target"] === null ? null : text(value["target"]),
    canReview: value["canReview"], canDownload: value["canDownload"], canInstall: value["canInstall"],
    blocker: text(value["blocker"]), phase: phase(value["phase"]), review, downloaded,
    error: value["error"] === null ? null : text(value["error"]),
  };
}
