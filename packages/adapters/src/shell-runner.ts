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

export function createShellRunner(opts: { summarize?: Summarizer; timeoutMs?: number; env?: Record<string, string> } = {}): ShellPort {
  const serial = new Mutex();
  const timeout = opts.timeoutMs ?? 15 * 60_000;
  const envOptions = opts.env === undefined ? {} : { env: opts.env, extendEnv: false };
  return {
    async run(dir, commands) {
      const results: { name: string; ok: boolean }[] = [];
      const failures: string[] = [];
      for (const c of commands) {
        const exec = () => execa(c.run, { cwd: dir, shell: true, reject: false, timeout, all: true, ...envOptions });
        const r = await (c.serial ? serial.run(exec) : exec());
        const ok = r.exitCode === 0;
        results.push({ name: c.name, ok });
        if (!ok) failures.push(`## ${c.name} (exit ${r.exitCode})\n${r.all.slice(-6000)}`);
        if (!ok) break;
      }
      if (!failures.length) return { ok: true, summary: `all ${results.length} checks passed`, results };
      return { ok: false, summary: await summarize(failures.join("\n\n"), opts.summarize), results };
    },
  };
}
