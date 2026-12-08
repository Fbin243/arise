import type { ConnectionAttempt, OauthStatus } from "@arise/sdk/ports";
import { spawnManaged } from "@arise/sdk/managed-process";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { claudeEnvironment } from "./claude-environment.js";

interface Process {
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number>;
  kill(): void;
}

interface Attempt {
  process?: Process;
  status: OauthStatus;
  done: Promise<void>;
  directory?: string;
  saving?: Promise<void>;
  cancelled?: boolean;
}

export function claudeSubscription(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  return (
    "loggedIn" in value &&
    value.loggedIn === true &&
    "authMethod" in value &&
    value.authMethod === "claude.ai" &&
    "subscriptionType" in value &&
    typeof value.subscriptionType === "string" &&
    ["pro", "max", "team", "enterprise"].includes(value.subscriptionType)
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
  private closed = false;
  constructor(
    private readonly spawn: (args: string[], timeout: number, directory?: string) => Process | Promise<Process>,
    private readonly allocate?: () => string,
    private readonly remove?: (directory: string) => void,
  ) {}

  async check(directory?: string): Promise<void> {
    await this.verify(directory);
  }

  private async verify(directory?: string, attempt?: Attempt): Promise<void> {
    const process = await this.spawn(["auth", "status", "--json"], 10_000, directory);
    if (attempt) {
      attempt.process = process;
      if (attempt.status.status !== "pending") process.kill();
    }
    const results = await Promise.allSettled([new Response(process.stdout).text(), process.exited, new Response(process.stderr).text()]);
    const output = results[0];
    const exited = results[1];
    if (results.some((result) => result.status === "rejected") || output.status !== "fulfilled" || exited.status !== "fulfilled")
      throw new Error("Claude Code authentication status could not be checked.");
    const text = output.value;
    const code = exited.value;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error("Claude Code could not report authentication status. Install or update Claude Code, then sign in again.");
    }
    if (code !== 0 || !claudeSubscription(value))
      throw new Error("Sign in to Claude Code with a Claude Pro, Max, Team, or Enterprise subscription before saving this profile.");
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
    if (this.closed) throw new Error("Claude sign-in is closed");
    if ([...this.attempts.values()].some((entry) => entry.status.status === "pending")) {
      throw new Error("A Claude sign-in is already running. Finish or cancel it before starting another.");
    }
    const id = `claude:${crypto.randomUUID()}`;
    const directory = this.allocate?.();
    let launched: Process | Promise<Process>;
    try {
      launched = this.spawn(["auth", "login", "--claudeai"], 600_000, directory);
    } catch (error) {
      if (directory !== undefined) this.remove?.(directory);
      throw error;
    }
    const attempt: Attempt = {
      status: { status: "pending" },
      done: Promise.resolve(),
      ...(directory === undefined ? {} : { directory }),
    };
    this.attempts.set(id, attempt);
    attempt.done = this.finish(attempt, launched)
      .catch(() => {
        if (attempt.status.status !== "pending") return;
        attempt.status = {
          status: "failed",
          message: "Claude Code sign-in could not be completed. Try again with the official Claude Code app.",
        };
      })
      .finally(() => {
        if (attempt.status.status !== "complete") this.cleanup(attempt);
      })
      .catch(() => {
        attempt.status = {
          status: "failed",
          message: "Claude sign-in state could not be removed. Cancel the attempt to retry cleanup.",
        };
      });
    return {
      kind: "command",
      attemptId: id,
      instructions: directory
        ? "Sign in with your Claude Pro, Max, Team, or Enterprise account in the browser opened by official Claude Code. This account has its own isolated login and history. Your other accounts are unchanged. No profile is saved until sign-in succeeds."
        : "Sign in with your Claude Pro, Max, Team, or Enterprise account in the browser opened by official Claude Code. This changes the shared Claude Code login on the daemon host. No profile is saved until sign-in succeeds.",
    };
  }

  private async finish(attempt: Attempt, launched: Process | Promise<Process>): Promise<void> {
    const process = await launched;
    attempt.process = process;
    if (attempt.status.status !== "pending") process.kill();
    const results = await Promise.allSettled([process.exited, this.output(process.stdout, attempt), this.output(process.stderr, attempt)]);
    delete attempt.process;
    const exited = results[0];
    if (results.some((result) => result.status === "rejected") || exited?.status !== "fulfilled")
      throw new Error("Claude sign-in process failed");
    const code = exited.value;
    if (attempt.status.status !== "pending") return;
    if (code !== 0) {
      attempt.status = {
        status: "failed",
        message: "Claude Code sign-in was cancelled, timed out, or failed. The previous saved profile was kept.",
      };
      return;
    }
    await this.verify(attempt.directory, attempt);
    if (attempt.status.status === "pending") attempt.status = { status: "complete" };
  }

  status(id: string): OauthStatus {
    const attempt = this.attempts.get(id);
    if (!attempt) return { status: "expired" };
    return attempt.status;
  }

  directory(id: string): string | undefined {
    return this.attempts.get(id)?.directory;
  }

  retain(id: string): void {
    const attempt = this.attempts.get(id);
    if (attempt?.status.status !== "complete") throw new Error("Claude sign-in is no longer available");
    this.attempts.delete(id);
  }

  persist(id: string, save: () => Promise<void>): Promise<void> {
    const attempt = this.attempts.get(id);
    if (attempt?.status.status !== "complete" || attempt.cancelled)
      return Promise.reject(new Error("Claude sign-in is no longer available"));
    const saving = Promise.resolve().then(save);
    attempt.saving = saving;
    return saving;
  }

  private cleanup(attempt: Attempt): void {
    if (attempt.directory === undefined) return;
    this.remove?.(attempt.directory);
    delete attempt.directory;
  }

  async cancel(id: string): Promise<void> {
    const attempt = this.attempts.get(id);
    if (!attempt) return;
    attempt.cancelled = true;
    await Promise.allSettled([attempt.saving]);
    if (!this.attempts.has(id)) return;
    const pending = attempt.status.status === "pending";
    attempt.status = { status: "expired" };
    if (pending) attempt.process?.kill();
    await attempt.done;
    this.cleanup(attempt);
    this.attempts.delete(id);
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.attempts.keys()].map((id) => this.cancel(id)));
  }
}

export function createClaudeLogin(env: NodeJS.ProcessEnv, root?: string): ClaudeLogin {
  const allocate =
    root === undefined
      ? undefined
      : () => {
          const directory = join(root, crypto.randomUUID(), "claude");
          mkdirSync(directory, { recursive: true, mode: 0o700 });
          return directory;
        };
  return new ClaudeLogin(
    (args, timeout, directory) => {
      const binary = Bun.which("claude", { PATH: env["PATH"] ?? "" });
      if (!binary) throw new Error("Claude Code is not available on the daemon PATH. Install Claude Code and restart Arise.");
      return spawnManaged([binary, ...args], { env: claudeEnvironment(env, directory) }).then((process) => {
        const timer = setTimeout(() => process.kill(), timeout);
        return { ...process, exited: process.exited.finally(() => clearTimeout(timer)) };
      });
    },
    allocate,
    (directory) => rmSync(dirname(directory), { recursive: true, force: true }),
  );
}
