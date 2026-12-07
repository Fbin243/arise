import { z } from "zod";
import { excluded } from "./backup-scope.js";
import { relativePath, validatedId } from "./path-safety.js";

const Rel = z.string().transform((value) => {
  relativePath(value);
  return value;
});

const ManifestSchema = z.strictObject({
  schema: z.union([z.literal(1), z.literal(2)]),
  id: z.string().transform(validatedId),
  createdAt: z.number().finite().nonnegative(),
  excluded: z.array(z.string()),
  files: z.array(
    z.strictObject({
      rel: Rel,
      size: z.number().int().nonnegative(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      mode: z.number().int().min(0).max(0o777),
    }),
  ),
  dirs: z.array(Rel),
  symlinks: z.array(
    z.strictObject({
      rel: Rel,
      target: z
        .string()
        .min(1)
        .refine((value) => !value.includes("\0")),
    }),
  ),
  external: z.array(z.string()),
});

export function parseSnapshotManifest(raw: unknown) {
  const manifest = ManifestSchema.parse(raw);
  const entries = [...manifest.files.map((file) => file.rel), ...manifest.dirs, ...manifest.symlinks.map((link) => link.rel)];
  if (entries.some((entry) => excluded(entry, manifest.schema))) throw new Error("snapshot entry is excluded from restoration");
  if (new Set(entries).size !== entries.length) throw new Error("duplicate snapshot paths");
  const leaves = new Set([...manifest.files.map((file) => file.rel), ...manifest.symlinks.map((link) => link.rel)]);
  for (const entry of entries) {
    const parts = entry.split("/");
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join("/");
      if (leaves.has(parent)) throw new Error("snapshot path has a non-directory ancestor");
    }
  }
  return manifest;
}
