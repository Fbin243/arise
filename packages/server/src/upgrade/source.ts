export const RELEASE_REPOSITORY = "Fbin243/arise";
export const GITHUB_API = "https://api.github.com";
export const TOKEN_ENV = "ARISE_UPGRADE_GITHUB_TOKEN";

export type SourceErrorCode =
  | "offline"
  | "timeout"
  | "unauthorized"
  | "forbidden"
  | "not-found"
  | "rate-limited"
  | "bad-response"
  | "too-large"
  | "bad-redirect";

export class SourceError extends Error {
  constructor(
    readonly code: SourceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SourceError";
  }
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
  fetch: Fetch;
  token: () => string | undefined;
  timeoutMs: number;
}

const AUTH_HOSTS = ["api.github.com", "github.com"];
const CDN_HOSTS = ["objects.githubusercontent.com", "release-assets.githubusercontent.com"];
const MAX_REDIRECTS = 4;

export function hostAllowed(host: string): boolean {
  return AUTH_HOSTS.includes(host) || CDN_HOSTS.includes(host) || host.endsWith(".githubusercontent.com");
}

export async function responseError(response: Response): Promise<SourceError> {
  await response.body?.cancel();
  const { status } = response;
  if (status === 401) return new SourceError("unauthorized", "GitHub rejected the configured token");
  if (
    status === 429 ||
    (status === 403 && (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after")))
  ) {
    return new SourceError("rate-limited", "GitHub rate limit reached; try again later");
  }
  if (status === 403) return new SourceError("forbidden", "GitHub denied access to the release repository");
  if (status === 404) return new SourceError("not-found", `release not found; for a private repository set ${TOKEN_ENV}`);
  return new SourceError("bad-response", `GitHub answered ${String(status)}`);
}

async function send(options: HttpOptions, url: URL, headers: Record<string, string>): Promise<Response> {
  const token = options.token();
  const authorize = token !== undefined && token !== "" && AUTH_HOSTS.includes(url.hostname);
  try {
    return await options.fetch(url.href, {
      redirect: "manual",
      headers: authorize ? { ...headers, authorization: `Bearer ${token}` } : headers,
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new SourceError("timeout", "the release server did not answer in time");
    }
    throw new SourceError("offline", "the release server is unreachable");
  }
}

function target(location: string | null, from: URL): URL {
  if (location === null) throw new SourceError("bad-redirect", "redirect without a location");
  const next = new URL(location, from);
  if (next.protocol !== "https:" || !hostAllowed(next.hostname)) {
    throw new SourceError("bad-redirect", `refusing to follow a redirect to ${next.hostname}`);
  }
  return next;
}

export async function request(options: HttpOptions, start: string, headers: Record<string, string>): Promise<Response> {
  let url = new URL(start);
  if (url.protocol !== "https:" || !hostAllowed(url.hostname)) throw new SourceError("bad-redirect", `refusing ${url.hostname}`);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await send(options, url, headers);
    if (response.status >= 300 && response.status < 400 && response.status !== 304) {
      url = target(response.headers.get("location"), url);
      continue;
    }
    return response;
  }
  throw new SourceError("bad-redirect", "too many redirects");
}

export async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new SourceError("too-large", "the download is larger than expected");
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new SourceError("too-large", "the download is larger than expected");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}
