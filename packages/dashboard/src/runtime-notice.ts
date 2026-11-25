import type { DoctorReport } from "./api";

export const OPENCODE_INSTALL_COMMAND = "curl -fsSL https://opencode.ai/install | bash";
export const OPENCODE_SITE = "https://opencode.ai";

export interface RuntimeNotice {
  title: string;
  detail: string;
  command: string;
  link: string;
}

export function runtimeNotice(report: Pick<DoctorReport, "checks"> | undefined): RuntimeNotice | undefined {
  const found = report?.checks.find((check) => check.id === "runtime");
  if (found === undefined || found.status !== "warn") return undefined;
  return {
    title: "Install opencode to run agents",
    detail: found.detail,
    command: OPENCODE_INSTALL_COMMAND,
    link: OPENCODE_SITE,
  };
}
