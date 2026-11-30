import { TOOL_CLASSES } from "./policy.js";

export const OPENCODE_TOOL_IDS: ReadonlySet<string> = new Set([...Object.keys(TOOL_CLASSES), "*", "external_directory"]);
