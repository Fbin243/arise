import { execa } from "execa";
import type { ShellPort } from "@arise/sdk/ports";

export type Summarizer = (text: string) => Promise<string>;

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

function failureReason(result: { timedOut: boolean; signal?: string; exitCode?: number }, timeout: number): string {
  if (result.timedOut) return `timed out after ${String(timeout)} ms${result.signal === undefined ? "" : `; signal ${result.signal}`}`;
  if (result.signal !== undefined) return `signal ${result.signal}`;
  if (result.exitCode !== undefined) return `exit ${String(result.exitCode)}`;
  return "terminated without an exit code";
}

export function createShellRunner(opts: { summarize?: Summarizer; timeoutMs?: number; env?: Record<string, string> } = {}): ShellPort {
  const serial = new Mutex();
  const timeout = opts.timeoutMs ?? 15 * 60_000;
  const envOptions = opts.env === undefined ? {} : { env: opts.env, extendEnv: false };
  return {
    async run(dir, commands) {
      const results: { name: string; ok: boolean }[] = [];
      const failures: string[] = [];
      const headings: string[] = [];
      for (const c of commands) {
        const deadline = c.timeoutMs ?? timeout;
        const exec = () => execa(c.run, { cwd: dir, shell: true, reject: false, timeout: deadline, all: true, ...envOptions });
        const r = await (c.serial ? serial.run(exec) : exec());
        const ok = r.exitCode === 0;
        results.push({ name: c.name, ok });
        if (!ok) {
          const heading = `## ${c.name} (${failureReason(r, deadline)})`;
          headings.push(heading);
          failures.push(`${heading}\n${r.all.slice(-6000)}`);
        }
        if (!ok) break;
      }
      if (!failures.length) return { ok: true, summary: `all ${results.length} checks passed`, results };
      const detail = await summarize(failures.join("\n\n"), opts.summarize);
      return { ok: false, summary: `${headings.join("\n")}\n${detail}`, results };
    },
  };
}
