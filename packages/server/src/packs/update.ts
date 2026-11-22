import { gt, prerelease, valid } from "semver";
import type { LockEntry } from "./lock.js";
import { remoteHead, remoteRef, remoteTags } from "./source.js";
import { type PackSpec, parseSpec, refOf, withRef } from "./spec.js";
import type { StageContext } from "./stage.js";

export interface UpdateTarget {
  spec: PackSpec;
  pin: string | null;
  latest: string | null;
  newer: boolean;
  recheck: boolean;
  note: string | undefined;
}

const SHA = /^[0-9a-f]{40}$/;

export function tagVersion(tag: string): string | null {
  const stripped = tag.replace(/^v/, "");
  return valid(stripped) === stripped ? stripped : null;
}

function same(spec: PackSpec, note?: string): UpdateTarget {
  return { spec, pin: null, latest: null, newer: false, recheck: false, note };
}

async function releaseTarget(spec: PackSpec, ref: string, entry: LockEntry, ctx: StageContext): Promise<UpdateTarget> {
  const current = tagVersion(ref);
  const info = await remoteRef(spec, ref, ctx.source);
  if (info.kind === "missing") return same(spec, `${ref} no longer exists on the remote`);
  if (info.kind === "branch") {
    const newer = info.commit !== null && info.commit !== entry.commit;
    return { spec, pin: info.commit, latest: info.commit?.slice(0, 12) ?? null, newer, recheck: false, note: undefined };
  }
  const moved =
    entry.commit !== null && info.commit !== null && info.commit !== entry.commit
      ? `tag ${ref} now points at ${info.commit.slice(0, 12)} but the lock holds ${entry.commit.slice(0, 12)}`
      : undefined;
  if (current === null) return same(spec, moved);
  const tags = await remoteTags(spec, ctx.source);
  const best = tags
    .flatMap(({ tag, commit }) => {
      const version = tagVersion(tag);
      return version === null || prerelease(version) !== null || !gt(version, current) ? [] : [{ tag, commit, version }];
    })
    .sort((a, b) => (gt(a.version, b.version) ? -1 : 1))[0];
  if (best === undefined) return same(spec, moved);
  return { spec: withRef(spec, best.tag), pin: best.commit, latest: best.version, newer: true, recheck: false, note: moved };
}

export async function updateTarget(entry: LockEntry, ctx: StageContext, cwd: string): Promise<UpdateTarget> {
  const spec = parseSpec(entry.source, cwd);
  if (spec.kind === "local" || spec.kind === "tarball")
    return { spec, pin: null, latest: null, newer: false, recheck: true, note: undefined };
  const ref = refOf(spec);
  if (ref !== undefined && SHA.test(ref)) return same(spec, "pinned to a commit");
  if (ref === undefined) {
    const head = await remoteHead(spec, ctx.source);
    return {
      spec,
      pin: head,
      latest: head?.slice(0, 12) ?? null,
      newer: head !== null && head !== entry.commit,
      recheck: false,
      note: undefined,
    };
  }
  return releaseTarget(spec, ref, entry, ctx);
}
