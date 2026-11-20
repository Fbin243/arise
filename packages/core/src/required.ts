import { ConfigError } from "./fsm/errors.js";

export function required<T>(value: T | null | undefined, name: string): T {
  if (value === null || value === undefined) throw new ConfigError(`missing ${name}`);
  return value;
}
