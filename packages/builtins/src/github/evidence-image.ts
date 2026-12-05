import { execa } from "execa";
import { EVIDENCE_BRANCH } from "./evidence.js";

const MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 5_000;
const blobUrl = /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+)\/blob\/([a-z0-9-]+)\/([^?#]+)\?raw=true$/i;
const originUrl =
  /^(?:https:\/\/(?:[^/\s@]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9-]+)\/([a-z0-9_.-]+?)(?:\.git)?$/i;

interface EvidenceSource {
  owner: string;
  repo: string;
  revision: string;
  path: string[];
}

type EvidenceFetch = (url: URL, options: RequestInit) => Promise<Response>;

function validSegment(value: string): boolean {
  return value !== "" && value !== "." && value !== ".." && !/[/\\\p{Cc}]/u.test(value);
}

function evidenceSource(source: string): EvidenceSource | undefined {
  const match = blobUrl.exec(source);
  if (!match || match[0] !== source || source.length > 4096) return;
  const [, owner, repo, revision, file] = match;
  if (!owner || !repo || !revision || !file || !validSegment(repo)) return;
  if (revision !== EVIDENCE_BRANCH && !/^[a-f0-9]{7,40}$/i.test(revision)) return;
  const path = file.split("/").map(decodeURIComponent);
  return path.every(validSegment) ? { owner, repo, revision, path } : undefined;
}

function matchesOrigin(origin: string, source: EvidenceSource): boolean {
  const match = originUrl.exec(origin.trim());
  return match?.[1]?.toLowerCase() === source.owner.toLowerCase() && match[2]?.toLowerCase() === source.repo.toLowerCase();
}

function contentsUrl({ owner, repo, path, revision }: EvidenceSource): URL {
  const url = new URL(`https://api.github.com/repos/${owner}/${repo}/contents/${path.map(encodeURIComponent).join("/")}`);
  url.searchParams.set("ref", revision);
  return url;
}

async function readImage(response: Response): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (response.status !== 200 || response.redirected || Number(response.headers.get("content-length")) > MAX_BYTES) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body?.getReader();
  if (!reader) return;
  let bytes = new Uint8Array(0);
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const nextSize = size + chunk.value.byteLength;
      if (nextSize > MAX_BYTES) {
        await reader.cancel();
        return;
      }
      if (nextSize > bytes.byteLength) {
        const expanded = new Uint8Array(Math.min(MAX_BYTES, Math.max(nextSize, bytes.byteLength * 2, 4096)));
        expanded.set(bytes);
        bytes = expanded;
      }
      bytes.set(chunk.value, size);
      size = nextSize;
    }
  } finally {
    reader.releaseLock();
  }
  return bytes.subarray(0, size);
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

function rasterType(bytes: Uint8Array): string | undefined {
  if (bytes.length < 16) return;
  if (
    startsWith(bytes, [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]) &&
    startsWith(bytes.subarray(-12), [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]) &&
    bytes.length > 45
  )
    return "image/png";
  if (startsWith(bytes, [255, 216, 255]) && startsWith(bytes.subarray(-2), [255, 217])) return "image/jpeg";
  const header = String.fromCharCode(...bytes.subarray(0, 16));
  if (/^GIF8[79]a/.test(header) && bytes.at(-1) === 59) return "image/gif";
  if (
    header.startsWith("RIFF") &&
    /^WEBPVP8[ LX]/.test(header.slice(8)) &&
    new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) === bytes.length - 8
  )
    return "image/webp";
  return undefined;
}

export function githubEvidenceReader(fetchImage: EvidenceFetch = fetch) {
  return async (input: {
    source: string;
    repoPath: string;
    token: string | undefined;
    signal: AbortSignal;
  }): Promise<Response | undefined> => {
    try {
      const source = evidenceSource(input.source);
      if (!source) return;
      const signal = AbortSignal.any([input.signal, AbortSignal.timeout(TIMEOUT_MS)]);
      const origin = await execa("git", ["remote", "get-url", "origin"], { cwd: input.repoPath, cancelSignal: signal });
      if (!matchesOrigin(origin.stdout, source)) return;
      const headers = new Headers({ accept: "application/vnd.github.raw+json", "user-agent": "arise" });
      if (input.token) headers.set("authorization", `Bearer ${input.token}`);
      const bytes = await readImage(await fetchImage(contentsUrl(source), { headers, redirect: "error", signal }));
      if (!bytes) return;
      const type = rasterType(bytes);
      return type ? new Response(bytes, { headers: { "content-type": type } }) : undefined;
    } catch {
      return undefined;
    }
  };
}
