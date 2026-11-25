import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type AppEnv, createEnv, parseEnv } from "../app/env.js";
import type { Vars } from "./env.js";

const WEBHOOK_SECRET = "ARISE_WEBHOOK_SECRET";
const GITHUB_TOKEN = "GITHUB_TOKEN";

export function readDotEnv(home: string): Vars {
  const file = join(home, ".env");
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
}

export function webhookSecretFile(home: string): string {
  return join(home, "state", "webhook-secret");
}

export function ensureWebhookSecret(home: string, env: AppEnv): void {
  if ((env.get(WEBHOOK_SECRET) ?? "") !== "") return;
  const file = webhookSecretFile(home);
  const stored = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  const secret = stored === "" ? randomBytes(24).toString("hex") : stored;
  if (stored === "") {
    mkdirSync(join(home, "state"), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${secret}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
  }
  env.set(WEBHOOK_SECRET, secret);
}

export function ensureApiToken(home: string, env: AppEnv, explicitOnly = false): string {
  const override = env.get("ARISE_API_TOKEN");
  if (override !== undefined && override !== "") return override;
  if (explicitOnly)
    throw new Error(
      "ARISE_HOST is not loopback: set ARISE_API_TOKEN in the environment; a generated token file is not used on exposed binds",
    );
  const file = join(home, "state", "api-token");
  mkdirSync(join(home, "state"), { recursive: true, mode: 0o700 });
  if (!existsSync(file)) writeFileSync(file, `${randomBytes(32).toString("hex")}\n`, { mode: 0o600, flag: "wx" });
  chmodSync(file, 0o600);
  const token = readFileSync(file, "utf8").trim();
  if (token === "") throw new Error(`API token file is empty: ${file}`);
  env.set("ARISE_API_TOKEN", token);
  return token;
}

export async function loadSecrets(
  home: string,
  processVars: Vars,
  githubToken: () => Promise<string>,
  explicitApiToken = false,
): Promise<AppEnv> {
  const env = createEnv({ ...readDotEnv(home), ...processVars });
  ensureWebhookSecret(home, env);
  ensureApiToken(home, env, explicitApiToken);
  if ((env.get(GITHUB_TOKEN) ?? "") === "") {
    const token = await githubToken();
    if (token !== "") env.set(GITHUB_TOKEN, token);
  }
  return env;
}
