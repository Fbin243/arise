import { z } from "zod/v4";
import { DESCRIPTION, ENABLED, duration, scriptPath, seconds } from "./common.js";
import { type ScriptFields, envNames, lowerEnv } from "./script.js";

const CHANNEL_TIMEOUT_SEC = 30;

export const ChannelSchema = z.strictObject({
  id: z.string().optional(),
  description: DESCRIPTION,
  send: scriptPath(),
  receive: z.string().min(1).optional(),
  pipeline: z.string().min(1).optional(),
  args: z.array(z.string()).default([]),
  env: envNames().optional(),
  defaults: z.record(z.string(), z.unknown()).default({}),
  timeout: duration().optional(),
  events: z.array(z.string()).default([]),
  enabled: ENABLED,
});

export type ChannelDoc = z.output<typeof ChannelSchema>;

export interface Channel extends ScriptFields {
  id: string;
  description: string;
  receive: string | undefined;
  pipeline?: string | undefined;
  defaults: Record<string, unknown>;
  events: string[];
  enabled: boolean;
}

export function lowerChannel(doc: ChannelDoc, id: string): Channel {
  return {
    id,
    description: doc.description,
    run: doc.send,
    args: doc.args,
    env: lowerEnv(doc.env),
    timeoutSec: doc.timeout === undefined ? CHANNEL_TIMEOUT_SEC : seconds(doc.timeout),
    receive: doc.receive,
    pipeline: doc.pipeline,
    defaults: doc.defaults,
    events: doc.events,
    enabled: doc.enabled,
  };
}
