import { readProcessEnv } from "../packages/server/src/boot/env.ts";

export function desktopE2eEnabled(): boolean {
  return process.platform === "darwin" && process.arch === "arm64" && readProcessEnv()["ARISE_DESKTOP_E2E"] === "1";
}

export function desktopE2eEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(readProcessEnv()).flatMap(([key, value]) =>
      value !== undefined && !key.startsWith("ARISE_") && !key.startsWith("TAURI_") ? [[key, value]] : [],
    ),
  );
}
