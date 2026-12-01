import type { DoctorReport } from "./api";

export const OPENCODE_INSTALL_COMMAND = "bun run runtime:install";
export const OPENCODE_SITE = "https://github.com/Fbin243/arise/blob/main/docs/setup.md#opencode-runtime";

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
    title: "Install the shared arise agent runtime",
    detail: `${found.detail}. Run this command from an arise source checkout, or follow setup for a verified release installer.`,
    command: OPENCODE_INSTALL_COMMAND,
    link: OPENCODE_SITE,
  };
}
