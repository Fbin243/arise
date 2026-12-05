import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { setup } from "../app/test-support.js";
import { FileLog } from "../infra/logger.js";

const png = Buffer.from(
  `iVBORw0KGgoAAAANSUhEUgAABkAAAAMgAQAAAABTu5P3AAAAs0lEQVR42u3BMQEAAADCoPVPbQhfo${"A".repeat(207)}gNcAdD4AAQpPYmEAAAAASUVORK5CYII=`,
  "base64",
);
export const sentinel = "fixture-github-credential-sentinel";
export const questId = "evidence";
export const revision = "0123456789abcdef0123456789abcdef01234567";
const captions = ["390x844-header-no-health", "390x844-palette-no-doctor", "1440x900-doctor-comparison"];
const publicImage = "https://images.example.test/public.png";

export function blob(file: string, ref = revision, repo = "demo/evidence"): string {
  return `https://github.com/${repo}/blob/${ref}/screenshots/${file}.png?raw=true`;
}

export function evidencePath(source: string): string {
  return `/api/quests/${questId}/evidence-image?${new URLSearchParams({ source })}`;
}

function imageResponse(): Response {
  return new Response(png, { headers: { "content-type": "application/vnd.github.raw+json" } });
}

function upstreamError(path: string, signal: AbortSignal | null | undefined): Response | Promise<Response> {
  switch (path.split("/").at(-1)) {
    case "missing.png":
      return new Response(`private upstream body ${sentinel}`, { status: 404 });
    case "denied.png":
      return new Response(`private upstream body ${sentinel}`, { status: 403 });
    case "redirect.png":
      return new Response(null, { status: 302, headers: { location: `https://untrusted.example.test/${sentinel}` } });
    case "oversized.png":
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(7 * 1024 * 1024));
            controller.enqueue(new Uint8Array(4 * 1024 * 1024));
            controller.close();
          },
        }),
      );
    case "declared-large.png":
      return new Response("a", { headers: { "content-length": "20000000" } });
    case "invalid.png":
      return new Response(`<svg>${sentinel}</svg>`, { headers: { "content-type": "image/png" } });
    case "timeout.png":
      return new Response(
        new ReadableStream({
          start(controller) {
            signal?.addEventListener("abort", () => controller.error(new Error(`fixture timeout ${sentinel}`)), { once: true });
          },
        }),
      );
    default:
      return imageResponse();
  }
}

const failures = ["missing", "denied", "invalid", "timeout", "redirect", "oversized", "declared-large"];
export const rejected = [
  blob("wrong-repo", revision, "demo/other"),
  blob("wrong-owner", revision, "other/evidence"),
  blob("injected").replace("github.com", "github.com.evil.example.test"),
  blob("injected").replace("github.com", "git@github.com"),
  blob("%2F..%2Fprivate"),
  blob("%2e%2e/other"),
  blob("%ZZ"),
  blob("wrong-ref", "main"),
  `${blob("extra-query")}&token=hidden`,
];

export function evidenceFixture(staticHandler?: (path: string) => Promise<Response | null>) {
  const logs = mkdtempSync(join(tmpdir(), "arise-evidence-log-"));
  const log = new FileLog(join(logs, "daemon.log"));
  const calls: { url: string; authorized: boolean; redirect: string | undefined; leaked: boolean }[] = [];
  const ctx = setup(
    {},
    undefined,
    {},
    {
      log,
      staticHandler,
      evidenceFetch: (url, init) => {
        const headers = new Headers(init.headers);
        const authorized = headers.get("authorization") === `Bearer ${sentinel}`;
        headers.delete("authorization");
        const leaked = `${url.href} ${JSON.stringify([...headers])} ${String(init.body)}`.includes(sentinel);
        calls.push({ url: url.href, authorized, redirect: init.redirect, leaked });
        if (!authorized) return Promise.resolve(new Response(null, { status: 401 }));
        return Promise.resolve(upstreamError(url.pathname, init.signal));
      },
    },
  );
  const prompt = [
    "## Screenshots and evidence",
    ...captions.map((caption) => `**${caption}**\n\n![${caption}](${blob(caption)})`),
    `![branch proof][evidence]\n\n[evidence]: ${blob("with%20spaces", "arise-evidence")}`,
    `[![public image](${publicImage})](https://reports.example.test/public-report)`,
    ...failures.map((name) => `![${name} proof](${blob(name)})`),
    "![unsafe proof](javascript:alert%281%29)",
    "![credential proof](https://user:password@images.example.test/evidence.png)",
    "![signed proof](https://images.example.test/evidence.png?access_token=hidden)",
    "![JWT proof](https://images.example.test/evidence.png?jwt=fixture-signed-credential)",
    "[Open report **![linked proof](https://images.example.test/missing.png)**](https://reports.example.test/report)",
    `<img src="${blob("html")}" alt="raw html proof">`,
    `[link only](${blob("link-only")})`,
    `\`![code only](${blob("code-only")})\``,
  ].join("\n\n");
  execFileSync("git", ["init", "-q", ctx.repo]);
  execFileSync("git", ["-C", ctx.repo, "remote", "add", "origin", "git@github.com:Demo/Evidence.git"]);
  ctx.engine.secrets.set("GITHUB_TOKEN", sentinel);
  const repoId = ctx.engine.store.repos.add(ctx.repo, "fixture");
  ctx.engine.store.quests.insert({ id: questId, title: "Screenshot evidence", prompt, pipeline: "simple", repoId, at: 1 });
  ctx.engine.store.quests.insert({
    id: "untrusted",
    title: "Untrusted sources",
    pipeline: "simple",
    repoId,
    at: 1,
    prompt: rejected.map((url) => `![invalid reference](${url})`).join("\n\n"),
  });
  return {
    ...ctx,
    calls,
    log,
    close() {
      ctx.engine.close();
      rmSync(ctx.dir, { recursive: true, force: true });
      rmSync(logs, { recursive: true, force: true });
    },
  };
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "../../../dashboard/dist");
  const fixture = evidenceFixture(async (path) => {
    const file = resolve(root, path === "/" ? "index.html" : `.${path}`);
    if (!file.startsWith(`${root}${sep}`)) return null;
    const content = Bun.file(file);
    return (await content.exists()) ? new Response(content) : null;
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/__fixture/public.png") return imageResponse();
      if (path === "/__fixture/observations" && fixture.auth.session(request.headers.get("cookie") ?? undefined)) {
        return Response.json({ calls: fixture.calls, logs: fixture.log.tail(100, "trace") });
      }
      return fixture.rawApp.fetch(request);
    },
  });
  process.on("SIGTERM", () => {
    server.stop(true).then(
      () => fixture.close(),
      () => fixture.close(),
    );
  });
  process.stdout.write(`${JSON.stringify({ origin: server.url.origin, login: `/auth?token=${fixture.auth.loginCode()}` })}\n`);
}
