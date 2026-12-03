import { z } from "zod";
import type { ActionDefinition, FactsApi } from "./action.js";
import type { StatusHint } from "./caps.js";
import type { ClientRepo } from "./client.js";
import type { Channel, Watcher } from "./extensions.js";
import type { Ports } from "./port-types.js";

export const API_VERSION = 1;

export interface EmittedEvent {
  name: string;
  payload: Record<string, unknown>;
  key?: string;
  keyLabel?: string;
}

export interface ProbeContext<O = unknown, C = unknown> {
  options: O;
  config: C;
  ports: Ports;
  env(name: string): string | undefined;
  repoPath: string | undefined;
  quest: { id: string; facts: FactsApi; hint(hint: StatusHint | null): void } | undefined;
  now: number;
}

export interface WebhookRequest {
  headers: Record<string, string>;
  raw: string;
  secret: string | undefined;
}

export interface WebhookParseContext<C = unknown> {
  config: C;
  env(name: string): string | undefined;
  repos(): ClientRepo[];
  warn(message: string): void;
  eventKeys?(name: string, prefix: string, labels?: readonly string[]): string[];
}

export interface WebhookParse {
  deliveryId?: string;
  repoPath?: string;
  events: EmittedEvent[];
}

export interface WebhookParser {
  verify?(req: WebhookRequest): Promise<boolean>;
  parse(req: WebhookRequest & { body: unknown }, ctx: WebhookParseContext): Promise<WebhookParse>;
}

export interface WebhookParserSpec<S extends z.ZodTypeAny> {
  config?: S;
  verify?(req: WebhookRequest): Promise<boolean>;
  parse(req: WebhookRequest & { body: unknown }, ctx: WebhookParseContext<z.infer<S>>): Promise<WebhookParse>;
}

export function defineWebhookParser<S extends z.ZodTypeAny = z.ZodUnknown>(spec: WebhookParserSpec<S>): WebhookParser {
  const configSchema: z.ZodTypeAny = spec.config ?? z.unknown();
  const { verify } = spec;
  return {
    ...(verify === undefined ? {} : { verify }),
    parse: (req, ctx) => spec.parse(req, { ...ctx, config: configSchema.parse(ctx.config) as z.infer<S> }),
  };
}

export interface Module {
  id: string;
  apiVersion: number;
  description?: string;
  configSchema?: z.ZodTypeAny;
  requiredEnv?: readonly string[];
  outputs?: readonly string[];
  actions?: readonly ActionDefinition[];
  watchers?: readonly Watcher[];
  events?: Record<string, z.ZodTypeAny>;
  webhooks?: Record<string, WebhookParser>;
  channels?: readonly Channel[];
}
