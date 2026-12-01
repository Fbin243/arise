import type { AppType } from "@arise/server/api";
import { type ClientResponse, hc } from "hono/client";
import { authenticatedFetch } from "./auth.js";
import { type ApiErrorDetails, errorCode, errorDetails } from "./error-details.js";
import { withEncodedParameters } from "./path-parameters.js";

export type ApiClient = ReturnType<typeof hc<AppType>>;

export type Fetcher = (input: Request | string | URL, init?: RequestInit) => Promise<Response>;

export function createApiClient(baseUrl: string, fetcher?: Fetcher): ApiClient {
  return withEncodedParameters(hc<AppType>(baseUrl, { fetch: fetcher ?? authenticatedFetch }));
}

export class ApiError extends Error {
  readonly problems: string[];
  readonly details: ApiErrorDetails;
  readonly code: string;
  readonly needsConfirm: boolean | undefined;
  readonly reasons: string[] | undefined;

  constructor(
    message: string,
    readonly status: number,
    problems: string[] = [],
    details: ApiErrorDetails = {},
  ) {
    const safe = errorDetails({ ...details, error: message, problems: details.problems ?? problems });
    super(safe.message);
    this.name = "ApiError";
    this.details = safe.details;
    this.problems = safe.details.problems?.filter((problem): problem is string => typeof problem === "string") ?? [];
    this.code = safe.details.code ?? errorCode(status);
    this.needsConfirm = safe.details.needsConfirm;
    this.reasons = safe.details.reasons;
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        httpStatus: this.status,
        message: this.message,
        ...this.details,
      },
    };
  }
}

export type Success<Body> = Body extends { error: string } ? never : Body;

function describe(status: number, body: unknown): ApiError {
  const safe = errorDetails(body);
  return new ApiError(safe.message ?? `HTTP ${String(status)}`, status, [], safe.details);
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
