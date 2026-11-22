import { isAbsolute, resolve } from "node:path";
import { PackError, cleanSubdir } from "./tree.js";

export type PackSpec =
  | { kind: "github"; owner: string; repo: string; subdir: string; ref: string | undefined }
  | { kind: "git"; url: string; subdir: string; ref: string | undefined }
  | { kind: "tarball"; url: string; subdir: string }
  | { kind: "local"; path: string };

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const REF = /^[A-Za-z0-9][A-Za-z0-9._/+-]*$/;
const GIT_SCHEMES = new Set(["https:", "ssh:", "file:"]);

function checkRef(ref: string): string {
  if (!REF.test(ref) || ref.includes("..") || ref.endsWith("/") || ref.endsWith(".lock"))
    throw new PackError(`invalid ref ${JSON.stringify(ref)}`);
  return ref;
}

function splitRef(text: string, after: number): { body: string; ref: string | undefined } {
  const at = text.lastIndexOf("@");
  if (at <= after) return { body: text, ref: undefined };
  return { body: text.slice(0, at), ref: checkRef(text.slice(at + 1)) };
}

function parseGithub(rest: string): PackSpec {
  const { body, ref } = splitRef(rest, -1);
  const [owner = "", repo = "", ...more] = body.split("/");
  if (!NAME.test(owner) || !NAME.test(repo))
    throw new PackError(`invalid github source github:${rest} (expected github:owner/repo[/subdir][@ref])`);
  return { kind: "github", owner, repo, subdir: cleanSubdir(more.join("/")), ref };
}

function parseGit(rest: string): PackSpec {
  const hash = rest.indexOf("#");
  const subdir = hash < 0 ? "" : cleanSubdir(rest.slice(hash + 1));
  const withoutFragment = hash < 0 ? rest : rest.slice(0, hash);
  const authorityEnd = withoutFragment.indexOf("/", withoutFragment.indexOf("://") + 3);
  const { body, ref } = splitRef(withoutFragment, authorityEnd);
  let url: URL;
  try {
    url = new URL(body);
  } catch {
    throw new PackError(`invalid git source git+${rest}`);
  }
  if (!GIT_SCHEMES.has(url.protocol)) throw new PackError(`unsupported git scheme ${url.protocol} (use git+https, git+ssh or git+file)`);
  return { kind: "git", url: body, subdir, ref };
}

function parseTarball(text: string): PackSpec {
  const hash = text.indexOf("#");
  const url = hash < 0 ? text : text.slice(0, hash);
  try {
    new URL(url);
  } catch {
    throw new PackError(`invalid tarball url ${JSON.stringify(url)}`);
  }
  return { kind: "tarball", url, subdir: hash < 0 ? "" : cleanSubdir(text.slice(hash + 1)) };
}

export function parseSpec(text: string, cwd: string): PackSpec {
  const value = text.trim();
  if (value === "" || /[\s\0]/.test(value) || value.startsWith("-")) throw new PackError(`invalid pack source ${JSON.stringify(text)}`);
  if (value.startsWith("github:")) return parseGithub(value.slice("github:".length));
  if (value.startsWith("git+")) return parseGit(value.slice("git+".length));
  if (/^https?:\/\//.test(value)) return parseTarball(value);
  const path = value.startsWith("file:") ? value.slice("file:".length) : value;
  return { kind: "local", path: isAbsolute(path) ? resolve(path) : resolve(cwd, path) };
}

export function specText(spec: PackSpec): string {
  switch (spec.kind) {
    case "github":
      return `github:${spec.owner}/${spec.repo}${spec.subdir === "" ? "" : `/${spec.subdir}`}${spec.ref === undefined ? "" : `@${spec.ref}`}`;
    case "git":
      return `git+${spec.url}${spec.ref === undefined ? "" : `@${spec.ref}`}${spec.subdir === "" ? "" : `#${spec.subdir}`}`;
    case "tarball":
      return `${spec.url}${spec.subdir === "" ? "" : `#${spec.subdir}`}`;
    case "local":
      return spec.path;
  }
}

export function refOf(spec: PackSpec): string | undefined {
  return spec.kind === "github" || spec.kind === "git" ? spec.ref : undefined;
}

export function withRef(spec: PackSpec, ref: string | undefined): PackSpec {
  if (spec.kind !== "github" && spec.kind !== "git") return spec;
  return { ...spec, ref };
}
