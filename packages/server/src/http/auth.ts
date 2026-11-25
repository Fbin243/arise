import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createMiddleware } from "hono/factory";
import { isAllowedOrigin } from "./origin.js";

export function apiAccess(d: { auth: ApiAuth; allowedOrigins: string[] }) {
  return createMiddleware(async (c, next) => {
    if (c.req.path === "/api/health" && c.req.method === "GET") return c.json({ ok: true });
    const bearer = d.auth.bearer(c.req.header("authorization"));
    const session = d.auth.session(c.req.header("cookie"));
    if (!bearer && !session) return c.json({ error: "API authentication required" }, 401);
    const sessionRead = session && (c.req.method === "GET" || c.req.method === "HEAD");
    if (!isAllowedOrigin(c.req.header("origin"), d.allowedOrigins, bearer || sessionRead)) {
      return c.json({ error: "origin not allowed" }, 403);
    }
    return await next();
  });
}

function equal(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export class ApiAuth {
  private readonly codes = new Map<string, number>();
  private readonly sessions = new Set<string>();

  constructor(private readonly token: string) {
    if (token === "") throw new Error("API token must not be empty");
  }

  bearer(header: string | undefined): boolean {
    return header?.startsWith("Bearer ") === true && equal(header.slice(7), this.token);
  }

  session(cookie: string | undefined): boolean {
    const value = cookie
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith("arise_session="))
      ?.slice(14);
    return value !== undefined && this.sessions.has(value);
  }

  loginCode(): string {
    const now = Date.now();
    for (const [code, expires] of this.codes) if (expires <= now) this.codes.delete(code);
    const code = randomBytes(32).toString("hex");
    this.codes.set(code, now + 120_000);
    return code;
  }

  login(code: string): string | undefined {
    const expires = this.codes.get(code);
    this.codes.delete(code);
    if (expires === undefined || expires <= Date.now()) return undefined;
    const session = randomBytes(32).toString("hex");
    this.sessions.add(session);
    return `arise_session=${session}; HttpOnly; SameSite=Strict; Path=/`;
  }
}
