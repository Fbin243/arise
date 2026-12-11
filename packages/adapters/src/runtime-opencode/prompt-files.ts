import { readFile } from "node:fs/promises";
import type { AgentFile } from "@arise/sdk/ports";

const INLINE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"]);

export interface PromptFile {
  uri: string;
  name: string;
}

export function inlinesFile(file: AgentFile): boolean {
  return INLINE.has(file.mime);
}

export function promptFiles(files: AgentFile[] | undefined): Promise<PromptFile[]> {
  const inline = (files ?? []).filter(inlinesFile);
  return Promise.all(
    inline.map(async (file) => ({ uri: `data:${file.mime};base64,${(await readFile(file.path)).toString("base64")}`, name: file.name })),
  );
}
