import { z } from "zod/v4";
import { seconds } from "./common.js";

const REF = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const DEFAULT_SCRIPT_TIMEOUT_SEC = 300;

export function envNames(): z.ZodType<string[] | Record<string, string>> {
  return z.union([
    z.array(z.string().regex(NAME, { message: "expected an environment variable name" })),
    z.record(z.string(), z.string().regex(REF, { message: "an env value is a $" + "{NAME} reference, never a literal" })),
  ]);
}

export function lowerEnv(env: string[] | Record<string, string> | undefined): Record<string, string> {
  if (env === undefined) return {};
  if (Array.isArray(env)) return Object.fromEntries(env.map((name) => [name, `\${${name}}`]));
  return env;
}

export interface ScriptFields {
  run: string;
  args: string[];
  env: Record<string, string>;
  timeoutSec: number;
}

export function lowerScript(
  run: string,
  doc: { args: string[]; env?: string[] | Record<string, string> | undefined; timeout?: string | undefined },
): ScriptFields {
  return {
    run,
    args: doc.args,
    env: lowerEnv(doc.env),
    timeoutSec: doc.timeout === undefined ? DEFAULT_SCRIPT_TIMEOUT_SEC : seconds(doc.timeout),
  };
}
