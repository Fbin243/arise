import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { userInfo } from "node:os";
import { z } from "zod";
import { ownerOperations, type OwnerOperation } from "./confirmation-policy.js";

const Grant = z.strictObject({ daemon: z.url(), operations: z.array(z.enum(ownerOperations)).max(ownerOperations.length) });
export const OwnerPolicySchema = z.strictObject({ version: z.literal(1), grants: z.array(Grant).max(100) });
type Policy = z.infer<typeof OwnerPolicySchema>;

export function ownerPolicyJsonSchema(): unknown {
  return z.toJSONSchema(OwnerPolicySchema);
}

export class OwnerPolicy {
  private readonly directory: string;
  private readonly file: string;

  constructor(home = userInfo().homedir) {
    this.directory = join(realpathSync(resolve(home)), ".arise", "cli-policy");
    this.file = join(this.directory, "policy.json");
  }

  private trustedDirectory(): void {
    const info = lstatSync(this.directory);
    if (
      !info.isDirectory() ||
      realpathSync(this.directory) !== this.directory ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o022) !== 0
    )
      throw new Error("CLI policy directory must be owner-controlled and not symlinked");
  }

  read(): Policy {
    try {
      this.trustedDirectory();
      const descriptor = openSync(this.file, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const info = fstatSync(descriptor);
        if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 || info.size > 65_536)
          throw new Error("CLI policy must be a private, bounded owner file");
        return OwnerPolicySchema.parse(JSON.parse(readFileSync(descriptor, "utf8")));
      } finally {
        closeSync(descriptor);
      }
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return { version: 1, grants: [] };
      throw error;
    }
  }

  allows(daemon: string, operation: string): boolean {
    try {
      return this.read().grants.some((grant) => grant.daemon === daemon && grant.operations.some((name) => name === operation));
    } catch {
      return false;
    }
  }

  change(daemon: string, operation: OwnerOperation, granted: boolean): void {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.trustedDirectory();
    const lock = join(this.directory, "write.lock");
    const descriptor = openSync(lock, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      const current = this.read().grants.find((grant) => grant.daemon === daemon)?.operations ?? [];
      const operations = current.filter((name) => name !== operation);
      if (granted) operations.push(operation);
      this.replace(daemon, operations);
    } finally {
      closeSync(descriptor);
      unlinkSync(lock);
    }
  }

  replace(daemon: string, operations: OwnerOperation[]): void {
    const policy = this.read();
    const next = OwnerPolicySchema.parse({
      version: 1,
      grants: [...policy.grants.filter((grant) => grant.daemon !== daemon), ...(operations.length === 0 ? [] : [{ daemon, operations }])],
    });
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.trustedDirectory();
    const temporary = join(this.directory, `${crypto.randomUUID()}.json`);
    writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    try {
      renameSync(temporary, this.file);
    } catch (error) {
      unlinkSync(temporary);
      throw error;
    }
  }
}
