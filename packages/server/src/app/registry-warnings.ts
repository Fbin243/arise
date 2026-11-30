import { type Registries, warnRegistries } from "@arise/core";
import { OPENCODE_TOOL_IDS } from "@arise/adapters";

export function registryWarnings(r: Registries): string[] {
  return warnRegistries(r, { runtimeToggles: OPENCODE_TOOL_IDS });
}
