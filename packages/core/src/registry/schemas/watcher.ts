import { z } from "zod/v4";
import { DESCRIPTION, ENABLED, duration, minutes, scriptPath } from "./common.js";
import { jsonSchemaObject } from "./action.js";
import { ThenSchema } from "./then.js";

export interface JobParam {
  name: string;
  description: string;
  required: boolean;
  default?: string | undefined;
}

const InstanceSchema = z.strictObject({ params: z.record(z.string(), z.string()).default({}), every: duration().optional() });

export const WatcherFileSchema = z.strictObject({
  id: z.string().optional(),
  description: DESCRIPTION,
  run: scriptPath(),
  params: jsonSchemaObject().optional(),
  every: duration().optional(),
  expires: duration().optional(),
  emits: z
    .array(
      z
        .string()
        .min(1)
        .refine((name) => !name.startsWith("request."), "request.* events are reserved for ingress routing"),
    )
    .default([]),
  ["then"]: ThenSchema.optional(),
  instances: z.array(InstanceSchema).default([]),
  deliver: z.array(z.string()).default([]),
  enabled: ENABLED,
});

export type WatcherDoc = z.output<typeof WatcherFileSchema>;

export interface WatcherFile {
  id: string;
  description: string;
  run: string;
  params: JobParam[];
  paramSchema: Record<string, unknown>;
  every: string | undefined;
  ttlMin: number | undefined;
  emits: string[];
  then: z.output<typeof ThenSchema> | undefined;
  instances: Array<{ params: Record<string, string>; every?: string | undefined }>;
  deliver: string[];
  enabled: boolean;
}

function paramsOf(schema: Record<string, unknown> | undefined): JobParam[] {
  const props = schema?.["properties"];
  if (typeof props !== "object" || props === null) return [];
  const required = Array.isArray(schema?.["required"]) ? (schema["required"] as unknown[]) : [];
  return Object.entries(props).map(([name, def]) => {
    const spec = typeof def === "object" && def !== null ? (def as Record<string, unknown>) : {};
    const dflt = spec["default"];
    return {
      name,
      description: typeof spec["description"] === "string" ? spec["description"] : "",
      required: required.includes(name),
      ...(typeof dflt === "string" ? { default: dflt } : {}),
    };
  });
}

export function lowerWatcher(doc: WatcherDoc, id: string): WatcherFile {
  return {
    id,
    description: doc.description,
    run: doc.run,
    params: paramsOf(doc.params),
    paramSchema: doc.params ?? { type: "object", properties: {} },
    every: doc.every,
    ttlMin: doc.expires === undefined ? undefined : minutes(doc.expires),
    emits: doc.emits,
    ["then"]: doc.then,
    instances: doc.instances,
    deliver: doc.deliver,
    enabled: doc.enabled,
  };
}
