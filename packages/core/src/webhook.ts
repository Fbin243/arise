import { createHmac, timingSafeEqual } from "node:crypto";
import { getPath, renderPaths, same, stringify } from "./engine/template.js";

export interface WebhookView {
  payload: unknown;
  headers: Record<string, string>;
  repo: string;
}

export function webhookViewOf(payload: Record<string, unknown>): WebhookView {
  const headers = payload["headers"];
  const repo = typeof payload["repo"] === "string" ? payload["repo"] : "";
  if ("payload" in payload && typeof headers === "object" && headers !== null && !Array.isArray(headers)) {
    const flat = Object.fromEntries(Object.entries(headers).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])));
    return { payload: payload["payload"], headers: flat, repo };
  }
  return { payload, headers: {}, repo };
}

export function hmacHeader(secret: string, raw: string, prefix: string): string {
  return `${prefix}${createHmac("sha256", secret).update(raw).digest("hex")}`;
}

export function verifyHmac(secret: string | undefined, raw: string, given: string | undefined, prefix: string): boolean {
  if (secret === undefined || secret === "" || given === undefined) return false;
  const want = Buffer.from(hmacHeader(secret, raw, prefix));
  const got = Buffer.from(given);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function lookup(view: WebhookView, path: string): unknown {
  return resolveRoot(view, path);
}

function resolveRoot(view: WebhookView, path: string): unknown {
  return path.startsWith("payload.") || path.startsWith("headers.") || path === "repo" ? getPath(view, path) : getPath(view.payload, path);
}

export function filterMatches(filter: Record<string, unknown>, view: WebhookView): boolean {
  return Object.entries(filter).every(([key, expected]) => same(resolveRoot(view, key), expected));
}

export function mapPayload(map: Record<string, string>, view: WebhookView): Record<string, unknown> {
  return Object.fromEntries(Object.entries(map).map(([k, path]) => [k, resolveRoot(view, path)]));
}

export function viewVars(view: WebhookView): Record<string, string> {
  return { repo: view.repo, payload: stringify(view.payload) };
}

export function renderBraces(tpl: string, view: WebhookView): string {
  return renderPaths(tpl, view).replace(/(?<!\{)\{([A-Za-z0-9_.-]+)\}(?!\})/g, (whole, path: string) => {
    const v = stringify(resolveRoot(view, path));
    return v === "" ? whole : v;
  });
}
