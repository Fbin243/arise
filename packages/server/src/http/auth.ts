import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createMiddleware } from "hono/factory";
import { markStartup } from "../boot/startup-profile.js";
import { isAllowedOrigin } from "./origin.js";

export function apiAccess(d: { auth: ApiAuth; allowedOrigins: string[] }) {
  return createMiddleware(async (c, next) => {
    if (c.req.path === "/api/health" && c.req.method === "GET") {
      const response = c.json({ ok: true });
      markStartup("health-response");
      return response;
    }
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

const SESSION_TTL_MS = 12 * 3_600_000;

function sessionValue(cookie: string | undefined): string | undefined {
  return cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("arise_session="))
    ?.slice(14);
}

function equal(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export class ApiAuth {
  private readonly codes = new Map<string, number>();
  private readonly revoked = new Map<string, number>();

  constructor(private readonly token: string) {
    if (token === "") throw new Error("API token must not be empty");
  }

  bearer(header: string | undefined): boolean {
    return header?.startsWith("Bearer ") === true && equal(header.slice(7), this.token);
  }

  private sign(payload: string): string {
    return createHmac("sha256", this.token).update(`arise-session:${payload}`).digest("hex");
  }

  session(cookie: string | undefined): boolean {
    const value = sessionValue(cookie);
    if (value === undefined || this.revoked.has(value)) return false;
    const [expires, nonce, signature, ...rest] = value.split(".");
    if (expires === undefined || nonce === undefined || signature === undefined || rest.length > 0) return false;
    const until = Number(expires);
    if (!Number.isSafeInteger(until) || until <= Date.now()) return false;
    return equal(signature, this.sign(`${expires}.${nonce}`));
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
    const now = Date.now();
    for (const [session, sessionExpires] of this.revoked) if (sessionExpires <= now) this.revoked.delete(session);
    const payload = `${String(now + SESSION_TTL_MS)}.${randomBytes(16).toString("hex")}`;
    const session = `${payload}.${this.sign(payload)}`;
    return `arise_session=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`;
  }

  logout(cookie: string | undefined): string {
    const value = sessionValue(cookie);
    if (value !== undefined) this.revoked.set(value, Date.now() + SESSION_TTL_MS);
    return "arise_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0";
  }
}
