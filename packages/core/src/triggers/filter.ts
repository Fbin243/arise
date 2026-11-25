import type { BusEvent } from "@arise/sdk/plugin";
import type { ScriptOutput } from "@arise/sdk/protocol";
import { recordOf } from "../script/protocol.js";

export function applyScriptFilter(output: ScriptOutput, event: BusEvent): BusEvent | undefined {
  if (output.kind === "silent") return undefined;
  if (output.kind === "failed") throw new Error(output.detail);
  if (output.kind === "text") return { ...event, payload: { text: output.text } };
  const value = output.value;
  if (value["ignore"] === true) return undefined;
  return { ...event, payload: "payload" in value ? recordOf(value["payload"]) : value };
}
