import { archiveProof, MAX_ARCHIVE } from "./ci-proof-archive.js";
import { array, number, object, repository, text } from "./ci-proof-data.js";

export type Http = (url: string, init: RequestInit) => Promise<Response>;

export async function bounded(response: Response, limit: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error("empty GitHub response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error("GitHub response exceeds limit");
      }
      chunks.push(item.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

export class Github {
  private readonly prefix: string;
  private readonly headers: Record<string, string>;

  constructor(
    repo: string,
    token: string,
    private readonly request: Http = fetch,
  ) {
    this.prefix = `https://api.github.com/repos/${repository(repo)}`;
    this.headers = { Authorization: `Bearer ${text(token)}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  }

  async get(path: string): Promise<unknown> {
    if ((path !== "" && !path.startsWith("/")) || path.includes("..")) throw new Error("invalid GitHub API path");
    const response = await this.request(`${this.prefix}${path}`, {
      headers: this.headers,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub API failed: ${response.status}`);
    return JSON.parse(Buffer.from(await bounded(response, 4 * MAX_ARCHIVE)).toString("utf8"));
  }

  async list(path: string, key?: string): Promise<unknown[]> {
    const result: unknown[] = [];
    for (let page = 1; page <= 10; page += 1) {
      const value = await this.get(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
      const items = array(key === undefined ? value : object(value)[key]);
      result.push(...items);
      if (items.length < 100) return result;
    }
    throw new Error("GitHub pagination exceeds limit");
  }

  async artifact(meta: Record<string, unknown>): Promise<unknown> {
    const id = number(meta["id"]);
    if (meta["expired"] !== false || number(meta["size_in_bytes"]) > MAX_ARCHIVE) throw new Error("expired or oversized artifact");
    const expires = Date.parse(text(meta["expires_at"]));
    if (!Number.isFinite(expires) || expires <= Date.now()) throw new Error("expired artifact");
    let response = await this.request(`${this.prefix}/actions/artifacts/${id}/zip`, {
      headers: this.headers,
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 302) response = await this.redirect(response);
    if (!response.ok) throw new Error(`artifact download failed: ${response.status}`);
    return archiveProof(await bounded(response, MAX_ARCHIVE), text(meta["digest"]));
  }

  private async redirect(response: Response): Promise<Response> {
    await response.body?.cancel();
    const url = new URL(text(response.headers.get("location"), 8192));
    const trusted = url.hostname.endsWith(".blob.core.windows.net") || url.hostname.endsWith(".githubusercontent.com");
    if (url.protocol !== "https:" || !trusted || url.username !== "" || url.password !== "") throw new Error("untrusted artifact redirect");
    return this.request(url.href, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  }
}
