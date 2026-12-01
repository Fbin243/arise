import { spawnManaged } from "@arise/sdk/managed-process";
import type { ShellCommandResult, ShellPort } from "@arise/sdk/ports";

export type Summarizer = (text: string) => Promise<string>;

interface ExecutionOptions {
  timeout: number;
  env: Record<string, string | undefined> | undefined;
}

async function execute(dir: string, command: string, options: ExecutionOptions): Promise<{ exitCode: number; all: string }> {
  const child = await spawnManaged(["/bin/sh", "-c", command], { cwd: dir, env: options.env });
  let all = "";
  let timedOut = false;
  const collect = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) all = `${all}${decoder.decode(chunk, { stream: true })}`.slice(-6000);
    all = `${all}${decoder.decode()}`.slice(-6000);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, options.timeout);
  try {
    await child.stdin.end();
    const [exitCode] = await Promise.all([child.exited, collect(child.stdout), collect(child.stderr)]);
    if (timedOut) throw new Error("shell command timed out");
    return { exitCode, all };
  } finally {
    clearTimeout(timer);
  }
}

export function completionSummarizer(complete: (model: string, prompt: string) => Promise<string>, model: string): Summarizer {
  return (text) =>
    complete(
      model,
      `Summarize these failing verification logs in at most 12 lines. Keep file paths, line numbers and error messages.

${text}`,
    );
}

class Mutex {
  private tail: Promise<void> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}

async function summarize(raw: string, summarizer: Summarizer | undefined): Promise<string> {
  const fallback = raw.slice(-3000);
  if (summarizer === undefined) return fallback;
  try {
    return await summarizer(raw);
  } catch {
    return fallback;
  }
}

const TAIL_LINES = 40;
const TAIL_CHARS = 4000;

function outputTail(text: string): string {
  const lines = text.trimEnd().split("\n");
  const tail = lines.slice(-TAIL_LINES).join("\n");
  return tail.length > TAIL_CHARS ? tail.slice(-TAIL_CHARS) : tail;
}

export function createShellRunner(
  opts: { summarize?: Summarizer; timeoutMs?: number; env?: Record<string, string | undefined> } = {},
): ShellPort {
  const serial = new Mutex();
  const timeout = opts.timeoutMs ?? 15 * 60_000;
  return {
    async run(dir, commands) {
      const results: ShellCommandResult[] = [];
      const failures: string[] = [];
      for (const c of commands) {
        const exec = () => execute(dir, c.run, { timeout, env: opts.env });
        const started = performance.now();
        const r = await (c.serial ? serial.run(exec) : exec());
        const ok = r.exitCode === 0;
        results.push({ name: c.name, ok, output: outputTail(r.all), durationMs: Math.round(performance.now() - started) });
        if (!ok) failures.push(`## ${c.name} (exit ${r.exitCode})\n${r.all.slice(-6000)}`);
        if (!ok) break;
      }
      if (!failures.length) return { ok: true, summary: `all ${results.length} checks passed`, results };
      return { ok: false, summary: await summarize(failures.join("\n\n"), opts.summarize), results };
    },
  };
}
