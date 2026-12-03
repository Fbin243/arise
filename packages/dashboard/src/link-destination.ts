import { parseHash, TABS } from "./router";

export type LinkDestination =
  | { kind: "internal" | "external"; href: string }
  | { kind: "blocked"; reason: string };

const scheme = /^[a-z][a-z\d+.-]*:/i;

function blocked(reason: string): LinkDestination {
  return { kind: "blocked", reason: `Cannot open link: ${reason}` };
}

export function webAddress(value: string): URL | null {
  if (!/^https?:\/\/[^/\\]/i.test(value) || /[\s\\\p{Cc}]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function linkDestination(value: string, dashboard: boolean): LinkDestination {
  if (dashboard && value.startsWith("#/") && !/[\s\\\p{Cc}]/u.test(value)) {
    const route = parseHash(value);
    if (route.tab !== "error" || value.split(/[/?]/)[1] === TABS.at(-1)) return { kind: "internal", href: value };
  }
  const protocol = value.match(scheme)?.[0].toLowerCase();
  switch (protocol) {
    case "https:":
    case "http:":
      return webAddress(value) ? { kind: "external", href: value } : blocked("the web address is invalid.");
    case "mailto:":
      return /^mailto:[^/?#\s\p{Cc}]+(?:\?[^#\s\p{Cc}]*)?$/iu.test(value)
        ? { kind: "external", href: value } : blocked("the email address is invalid.");
    case "file:":
      return blocked("local file links are not supported. Open the file from your file manager.");
    case "openchamber:":
      return blocked("OpenChamber links are not supported. Open the session from OpenChamber.");
    case undefined:
      return blocked(value ? "relative links are not supported. Use an absolute web address." : "the destination is missing or unsafe.");
    default:
      return blocked("the destination uses an unsupported URL scheme.");
  }
}
