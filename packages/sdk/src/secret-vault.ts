import type { SecretVault } from "./local-secret.js";
import { runManagedCommand } from "./managed-command.js";

type VaultRead = (program: string, args: string[]) => Promise<{ stdout: string }>;

const readVault: VaultRead = (program, args) => runManagedCommand([program, ...args]);

export function secretVault(platform: string, runtime: SecretVault | undefined, read: VaultRead = readVault): SecretVault | null {
  if (platform !== "darwin") return null;
  if (runtime !== undefined) return runtime;
  return {
    async get(key) {
      try {
        const { stdout } = await read("/usr/bin/security", ["find-generic-password", "-s", key.service, "-a", key.name, "-w"]);
        return stdout.trim();
      } catch (error) {
        if (error instanceof Error && "exitCode" in error && error.exitCode === 44) return null;
        throw new Error("Keychain credential access denied or unavailable; Node clients need Bun or ARISE_API_TOKEN");
      }
    },
    set: () => Promise.reject(new Error("Start the Arise daemon to migrate the credential into Keychain")),
  };
}
