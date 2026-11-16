import { execa } from "execa";
import { generateText } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import type { VerifyPort } from "@arise/core";

export type Summarizer = (text: string) => Promise<string>;

export function anthropicSummarizer(model: string): Summarizer {
  const id = model.replace(/^anthropic\//, "");
  return async (text) => {
    const r = await generateText({
      model: anthropic(id),
      prompt: `Summarize these failing verification logs in at most 12 lines. Keep file paths, line numbers and error messages.\n\n${text}`,
    });
    return r.text;
  };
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

export function createShellVerifier(opts: { summarize?: Summarizer; timeoutMs?: number; env?: Record<string, string> } = {}): VerifyPort {
  const serial = new Mutex();
  const timeout = opts.timeoutMs ?? 15 * 60_000;
  return {
    async run(dir, commands) {
      const results: { name: string; ok: boolean }[] = [];
      const failures: string[] = [];
      for (const c of commands) {
        const exec = () => execa(c.run, { cwd: dir, shell: true, reject: false, timeout, all: true, env: opts.env, extendEnv: !opts.env });
        const r = await (c.serial ? serial.run(exec) : exec());
        const ok = r.exitCode === 0;
        results.push({ name: c.name, ok });
        if (!ok) failures.push(`## ${c.name} (exit ${r.exitCode})\n${(r.all ?? "").slice(-6000)}`);
        if (!ok) break;
      }
      if (!failures.length) return { ok: true, summary: `all ${results.length} checks passed`, results };
      const raw = failures.join("\n\n");
      let summary = raw.slice(-3000);
      if (opts.summarize) {
        try {
          summary = await opts.summarize(raw);
        } catch {
          summary = raw.slice(-3000);
        }
      }
      return { ok: false, summary, results };
    },
  };
}
