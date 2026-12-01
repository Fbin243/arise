import { ApiError } from "@arise/client";
import { z } from "zod";
import type { ToolContext } from "./tools.js";

export const secretReference = z.string().regex(/^secret:[A-Za-z0-9_-]{16,128}$/);
const consumed = new WeakMap<ToolContext, Set<string>>();

export async function consumePrivate(ctx: ToolContext, reference: string): Promise<string> {
  const consume = ctx.options.consumeSecret;
  if (consume === undefined) throw new ApiError("Private input unavailable; use dashboard", 403);
  const seen = consumed.get(ctx) ?? new Set<string>();
  consumed.set(ctx, seen);
  if (seen.has(reference)) throw new ApiError("Secret reference already consumed", 403);
  if (seen.size >= 1024) throw new ApiError("Private input session capacity reached; reconnect", 403);
  seen.add(reference);
  const value = await consume(reference);
  if (value.length === 0 || value.length > 262_144) throw new ApiError("Private input unavailable; use dashboard", 403);
  return value;
}

export async function privateOperation<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw new ApiError("Private operation failed; continue in dashboard", error instanceof ApiError ? error.status : 403);
  }
}
