import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { secretVault } from "./secret-vault.js";

export interface SecretVault {
  get(key: { service: string; name: string }): Promise<string | null>;
  set(key: { service: string; name: string; value: string }): Promise<void>;
}

const defaultVault = secretVault(process.platform, typeof Bun === "undefined" ? undefined : Bun.secrets);
const credentials = new WeakMap<SecretVault, Map<string, Promise<string>>>();

export function cachedLocalSecret(
  location: { home: string; name: string; create?: () => string },
  vault: SecretVault | null = defaultVault,
): Promise<string> {
  if (vault === null) return localSecret(location, null);
  if (location.create !== undefined) mkdirSync(location.home, { recursive: true, mode: 0o700 });
  const key = `${realpathSync(location.home)}:${location.name}`;
  let values = credentials.get(vault);
  if (values === undefined) {
    values = new Map();
    credentials.set(vault, values);
  }
  let value = values.get(key);
  if (value === undefined) {
    value = localSecret(location, vault);
    values.set(key, value);
  }
  return value;
}

export async function localSecret(
  location: { home: string; name: string; create?: () => string },
  vault: SecretVault | null = defaultVault,
): Promise<string> {
  const file = join(location.home, "state", location.name);
  if (vault === null) return fileSecret(file, location);
  if (location.create !== undefined) mkdirSync(location.home, { recursive: true, mode: 0o700 });
  const key = { service: "arise.local", name: `${realpathSync(location.home)}:${location.name}` };
  const stored = await vault.get(key);
  if (stored !== null && stored.trim() === "") throw new Error("Stored credential is empty");
  const legacy = readLegacy(file);
  if (stored !== null) {
    return storedSecret(stored, legacy, file);
  }
  const value = legacy ?? location.create?.();
  if (value === undefined || value === "") throw new Error("Local credential missing or empty");
  await vault.set({ ...key, value });
  if ((await vault.get(key)) !== value) throw new Error("Credential storage verification failed");
  if (legacy !== undefined) removeLegacy(file, value);
  return value;
}

function storedSecret(stored: string, legacy: string | undefined, file: string): string {
  if (legacy !== undefined && legacy !== stored) throw new Error("Stored credential conflicts with legacy file");
  if (legacy !== undefined) removeLegacy(file, stored);
  return stored;
}

function readLegacy(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8").trim();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

function removeLegacy(file: string, stored: string): void {
  const current = readLegacy(file);
  if (current === undefined) return;
  if (current !== stored) throw new Error("Stored credential conflicts with legacy file");
  try {
    unlinkSync(file);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

function fileSecret(file: string, location: { home: string; create?: () => string }): string {
  if (!existsSync(file)) {
    const value = location.create?.();
    if (value === undefined || value === "") throw new Error("Local credential missing or empty");
    mkdirSync(join(location.home, "state"), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${value}\n`, { mode: 0o600, flag: "wx" });
  }
  chmodSync(file, 0o600);
  const value = readFileSync(file, "utf8").trim();
  if (value === "") throw new Error("Local credential missing or empty");
  return value;
}
