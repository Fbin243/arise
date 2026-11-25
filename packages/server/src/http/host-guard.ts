import { createMiddleware } from "hono/factory";

const HOST = /^(\[[0-9a-f:.]+\]|[a-z0-9][a-z0-9.-]*)(?::(\d{1,5}))?$/;
const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];

interface Parsed {
  name: string;
  port: string | undefined;
}

function parse(value: string): Parsed | undefined {
  const match = HOST.exec(value.trim().toLowerCase());
  const name = match?.[1];
  return name === undefined ? undefined : { name, port: match?.[2] };
}

export class HostAllowlist {
  private readonly names = new Set(LOOPBACK);
  private readonly exact = new Set<string>();

  constructor(extra: string[] = []) {
    for (const entry of extra) this.add(entry);
  }

  add(entry: string): void {
    const parsed = parse(entry);
    if (parsed === undefined) throw new Error(`invalid allowed host: ${entry}`);
    if (parsed.port === undefined) this.names.add(parsed.name);
    else this.exact.add(`${parsed.name}:${parsed.port}`);
  }

  allows(host: string | undefined): boolean {
    if (host === undefined) return false;
    const parsed = parse(host);
    if (parsed === undefined) return false;
    return this.names.has(parsed.name) || (parsed.port !== undefined && this.exact.has(`${parsed.name}:${parsed.port}`));
  }

  origins(): string[] {
    return [...this.names, ...this.exact]
      .filter((entry) => !LOOPBACK.includes(entry))
      .flatMap((entry) => [`http://${entry}`, `https://${entry}`]);
  }
}

export function hostGuard(hosts: HostAllowlist) {
  return createMiddleware(async (c, next) => {
    const candidates = [c.req.header("host"), new URL(c.req.url).host];
    const seen = candidates.filter((host): host is string => host !== undefined && host !== "");
    if (seen.length === 0 || !seen.every((host) => hosts.allows(host))) {
      return c.json({ error: "host not allowed" }, 403);
    }
    return await next();
  });
}
