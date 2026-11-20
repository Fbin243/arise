import type { TimeFormat } from "./settings";
import { getSettings } from "./settings-store";

export function timeOptions(format: TimeFormat): Intl.DateTimeFormatOptions {
  if (format === "12h") return { hour12: true };
  if (format === "24h") return { hour12: false };
  return {};
}

export function formatTime(ms: number, format: TimeFormat = getSettings().timeFormat): string {
  return new Date(ms).toLocaleTimeString(undefined, timeOptions(format));
}

export function formatSchedule(ms: number, format: TimeFormat = getSettings().timeFormat): string {
  return new Date(ms).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...timeOptions(format),
  });
}

export function formatDateTime(ms: number, format: TimeFormat = getSettings().timeFormat): string {
  return new Date(ms).toLocaleString(undefined, timeOptions(format));
}
