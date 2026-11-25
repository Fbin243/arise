import type { Fetcher } from "./api.js";

export async function readApiToken(): Promise<string> {
  const override = process.env["ARISE_API_TOKEN"];
  if (override !== undefined && override !== "") return override;
  const { readFile } = await import("node:fs/promises");
  const { homedir } = await import("node:os");
  const { join } = await import("node:path");
  const file = join(process.env["ARISE_HOME"] ?? join(homedir(), ".arise"), "state", "api-token");
  try {
    const token = (await readFile(file, "utf8")).trim();
    if (token !== "") return token;
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
  }
  throw new Error(
    `API token missing. Start the arise daemon first, set ARISE_API_TOKEN, or point ARISE_HOME at the daemon home (${file}).`,
  );
}

export const authenticatedFetch: Fetcher = async (input, init) => {
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
  if (!("window" in globalThis) && !headers.has("authorization")) headers.set("authorization", `Bearer ${await readApiToken()}`);
  return await fetch(input, { ...init, headers });
};
