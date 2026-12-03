import { ApiError, agentSurface, type ApiClient, type SurfaceOperationId, type SurfaceRisk } from "@arise/client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export interface ServerOptions {
  target?: string;
  readOnly?: boolean;
  consumeSecret?: (reference: string) => Promise<string>;
  deliverPrivate?: (request: { operation: SurfaceOperationId; target: string; value: unknown }) => Promise<void>;
}

export interface ToolContext {
  server: McpServer;
  api: ApiClient;
  options: ServerOptions;
}

export const id = z
  .string()
  .trim()
  .min(1)
  .refine((value) => value !== "." && value !== "..", "Exact identifier required");
export const object = z.record(z.string(), z.json());
export const stringMap = z.record(z.string(), z.string());
export const repoShape = { repo: id.optional() };
export const scopeShape = { scope: z.enum(["user", "project"]), ...repoShape };
const errorSchema = z
  .object({
    code: z.string(),
    message: z.string(),
    httpStatus: z.number().optional(),
  })
  .catchall(z.json());
const outputSchema = z.object({ data: z.json().optional(), error: errorSchema.optional() });

interface Definition<S extends z.ZodRawShape> {
  name: string;
  operation: SurfaceOperationId;
  shape: S;
  run: (input: z.output<z.ZodObject<S>>, signal: AbortSignal) => Promise<unknown>;
  emergency?: boolean;
  risk?: SurfaceRisk;
  normalize?: (input: z.output<z.ZodObject<S>>) => Promise<z.output<z.ZodObject<S>>>;
}

export function toolFailure(error: unknown) {
  const payload =
    error instanceof ApiError
      ? error.toJSON()
      : {
          error: { code: "MCP_OPERATION_FAILED", message: "Operation failed; inspect daemon diagnostics privately" },
        };
  return { isError: true, structuredContent: payload, content: [{ type: "text" as const, text: JSON.stringify(payload) }] };
}

function assertWritable<S extends z.ZodRawShape>(ctx: ToolContext, def: Definition<S>): void {
  const risk = def.risk ?? agentSurface[def.operation].risk;
  if (def.emergency === true || risk === "R") return;
  if (ctx.options.readOnly === true) throw new ApiError("MCP is read-only; use dashboard for mutations", 403);
}

export function register<S extends z.ZodRawShape>(ctx: ToolContext, def: Definition<S>): void {
  const risk = def.risk ?? agentSurface[def.operation].risk;
  const schema = z.strictObject(def.shape);
  ctx.server.registerTool<typeof outputSchema, typeof schema>(
    def.name,
    {
      description: `${def.operation}: ${risk === "R" ? "Read daemon data" : "Changes daemon state"}; returns native data with full identifiers`,
      inputSchema: schema,
      outputSchema,
      annotations: {
        readOnlyHint: risk === "R",
        destructiveHint: risk === "D",
        idempotentHint: risk === "R",
        openWorldHint: risk !== "R",
      },
    },
    async (input, extra) => {
      try {
        if (new TextEncoder().encode(JSON.stringify(input)).byteLength > 262_144)
          throw new ApiError("Input exceeds 262144 UTF-8 JSON bytes", 400);
        const parsed = z.strictObject(def.shape).parse(input);
        const normalized = def.normalize === undefined ? parsed : await def.normalize(parsed);
        assertWritable(ctx, def);
        const data = z.json().parse(await def.run(normalized, extra.signal));
        return { structuredContent: { data }, content: [{ type: "text", text: JSON.stringify({ data }) }] };
      } catch (error) {
        return toolFailure(error);
      }
    },
  );
}

export function queryRepo(input: { repo?: string | undefined }) {
  return input.repo === undefined ? {} : { repo: input.repo };
}

export function queryScope(input: { scope: "user" | "project"; repo?: string | undefined }) {
  if (input.scope === "project" && input.repo === undefined) throw new ApiError("Project scope requires repo", 400);
  if (input.scope === "user" && input.repo !== undefined) throw new ApiError("User scope cannot include repo", 400);
  return { scope: input.scope, ...queryRepo(input) };
}

export function normalizeScope<T extends Parameters<typeof queryScope>[0]>(input: T): Promise<T> {
  queryScope(input);
  return Promise.resolve(input);
}
