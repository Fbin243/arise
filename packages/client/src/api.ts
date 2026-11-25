import type { AppType } from "@arise/server/api";
import { type ClientResponse, hc } from "hono/client";
import { authenticatedFetch } from "./auth.js";

export type ApiClient = ReturnType<typeof hc<AppType>>;

export type Fetcher = (input: Request | string | URL, init?: RequestInit) => Promise<Response>;

export function createApiClient(baseUrl: string, fetcher?: Fetcher): ApiClient {
  return hc<AppType>(baseUrl, { fetch: fetcher ?? authenticatedFetch });
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly problems: string[] = [],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type Success<Body> = Body extends { error: string } ? never : Body;

function describe(status: number, body: unknown): ApiError {
  if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") {
    const problems =
      "problems" in body && Array.isArray(body.problems) ? body.problems.filter((p): p is string => typeof p === "string") : [];
    return new ApiError(body.error, status, problems);
  }
  return new ApiError(`HTTP ${String(status)}`, status);
}

export type Data<Call extends (...args: never[]) => Promise<Settled>> = Success<BodyOf<Awaited<ReturnType<Call>>>>;

export type BodyOf<Res> = Res extends ClientResponse<infer Body, number, string> ? Body : never;

interface Settled {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

async function readBody(res: Settled): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export async function unwrap<Res extends Settled>(res: Res | Promise<Res>): Promise<Success<BodyOf<Res>>> {
  const settled = await res;
  const body = await readBody(settled);
  if (!settled.ok) throw describe(settled.status, body);
  return body as Success<BodyOf<Res>>;
}
