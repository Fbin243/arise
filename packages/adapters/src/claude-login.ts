import type { ConnectionAttempt, OauthStatus } from "@arise/sdk/ports";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { claudeEnvironment } from "./claude-environment.js";

interface Process {
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number>;
  kill(): void;
}

interface Attempt {
  process: Process;
  status: OauthStatus;
  done: Promise<void>;
  directory?: string;
}

export function claudeSubscription(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  return (
    "loggedIn" in value &&
    value.loggedIn === true &&
    "authMethod" in value &&
    value.authMethod === "claude.ai" &&
    "subscriptionType" in value &&
    (value.subscriptionType === "pro" || value.subscriptionType === "max")
  );
}

export function claudeLoginUrl(text: string): string | undefined {
  const clean = text.split(String.fromCharCode(27)).join(" ");
  for (const match of clean.matchAll(/https:\/\/[^\s<>"']+/g)) {
    if (!URL.canParse(match[0])) continue;
    const url = new URL(match[0]);
    if (url.origin === "https://claude.ai" && url.pathname === "/oauth/authorize") return url.href;
  }
  return undefined;
}

export class ClaudeLogin {
  private readonly attempts = new Map<string, Attempt>();
  constructor(
    private readonly spawn: (args: string[], timeout: number, directory?: string) => Process,
    private readonly allocate?: () => string,
    private readonly cleanup?: (directory: string) => void,
  ) {}

  async check(directory?: string): Promise<void> {
    const process = this.spawn(["auth", "status", "--json"], 10_000, directory);
    const [text, code] = await Promise.all([new Response(process.stdout).text(), process.exited, new Response(process.stderr).text()]);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error("Claude Code could not report authentication status. Install or update Claude Code, then sign in again.");
    }
    if (code !== 0 || !claudeSubscription(value))
      throw new Error("Sign in to Claude Code with a Claude Pro or Max subscription before saving this profile.");
  }

  private async output(stream: ReadableStream<Uint8Array>, attempt: Attempt): Promise<void> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let tail = "";
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        tail = (tail + decoder.decode(chunk.value, { stream: true })).slice(-8192);
        const url = claudeLoginUrl(tail);
        if (url) attempt.status = { ...attempt.status, url };
      }
    } finally {
      reader.releaseLock();
    }
  }

  start(): ConnectionAttempt {
    if ([...this.attempts.values()].some((entry) => entry.status.status === "pending")) {
      throw new Error("A Claude sign-in is already running. Finish or cancel it before starting another.");
    }
    const id = `claude:${crypto.randomUUID()}`;
    const directory = this.allocate?.();
    let process: Process;
    try {
      process = this.spawn(["auth", "login", "--claudeai"], 600_000, directory);
    } catch (error) {
      if (directory !== undefined) this.cleanup?.(directory);
      throw error;
    }
    const attempt: Attempt = {
      process,
      status: { status: "pending" },
      done: Promise.resolve(),
      ...(directory === undefined ? {} : { directory }),
    };
    this.attempts.set(id, attempt);
    attempt.done = this.finish(attempt)
      .catch(() => {
        attempt.status = {
          status: "failed",
          message: "Claude Code sign-in could not be completed. Try again with the official Claude Code app.",
        };
      })
      .finally(() => {
        if (attempt.status.status !== "failed") return;
        try {
          this.discard(attempt);
        } catch {
          attempt.status = {
            status: "failed",
            message: "Claude sign-in failed and its temporary namespace could not be removed. Retry cancellation.",
          };
        }
      });
    return {
      kind: "command",
      attemptId: id,
      instructions: directory
        ? "Sign in with your Claude Pro or Max account in the browser opened by official Claude Code. This account has its own isolated login and history. Your other accounts are unchanged. No profile is saved until sign-in succeeds."
        : "Sign in with your Claude Pro or Max account in the browser opened by official Claude Code. This changes the shared Claude Code login on the daemon host. No profile is saved until sign-in succeeds.",
    };
  }

  private async finish(attempt: Attempt): Promise<void> {
    const [code] = await Promise.all([
      attempt.process.exited,
      this.output(attempt.process.stdout, attempt),
      this.output(attempt.process.stderr, attempt),
    ]);
    if (attempt.status.status !== "pending") return;
    if (code !== 0) {
      attempt.status = {
        status: "failed",
        message: "Claude Code sign-in was cancelled, timed out, or failed. The previous saved profile was kept.",
      };
      return;
    }
    await this.check(attempt.directory);
    attempt.status = { status: "complete" };
  }

  status(id: string): OauthStatus {
    const attempt = this.attempts.get(id);
    if (!attempt) return { status: "expired" };
    return attempt.status;
  }

  directory(id: string): string | undefined {
    return this.attempts.get(id)?.directory;
  }

  commit(id: string): void {
    const attempt = this.attempts.get(id);
    if (attempt?.status.status !== "complete") throw new Error("Claude login is not complete");
    delete attempt.directory;
  }

  private discard(attempt: Attempt): void {
    if (attempt.directory !== undefined) this.cleanup?.(attempt.directory);
    delete attempt.directory;
  }

  async cancel(id: string): Promise<void> {
    const attempt = this.attempts.get(id);
    if (!attempt) return;
    const pending = attempt.status.status === "pending";
    attempt.status = { status: "expired" };
    if (pending) attempt.process.kill();
    await attempt.done;
    this.discard(attempt);
    this.attempts.delete(id);
  }

  async close(): Promise<void> {
    await Promise.all([...this.attempts.keys()].map((id) => this.cancel(id)));
  }
}

export function createClaudeLogin(env: NodeJS.ProcessEnv, root?: string): ClaudeLogin {
  const owned = new Set<string>();
  const allocate =
    root === undefined
      ? undefined
      : () => {
          const directory = join(root, crypto.randomUUID(), "claude");
          mkdirSync(root, { recursive: true, mode: 0o700 });
          mkdirSync(dirname(directory), { mode: 0o700 });
          try {
            mkdirSync(directory, { mode: 0o700 });
            owned.add(directory);
          } catch (error) {
            rmSync(dirname(directory), { recursive: true, force: true });
            throw error;
          }
          return directory;
        };
  return new ClaudeLogin(
    (args, timeout, directory) => {
      const binary = Bun.which("claude", { PATH: env["PATH"] ?? "" });
      if (!binary) throw new Error("Claude Code is not available on the daemon PATH. Install Claude Code and restart Arise.");
      return Bun.spawn([binary, ...args], {
        env: claudeEnvironment(env, directory),
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        timeout,
      });
    },
    allocate,
    (directory) => {
      if (
        root === undefined ||
        !owned.has(directory) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/claude$/.test(relative(root, directory))
      )
        throw new Error("Refusing to remove a namespace not owned by this login attempt");
      rmSync(dirname(directory), { recursive: true, force: true });
      owned.delete(directory);
    },
  );
}
