const staticSteps = ["lint", "format:check", "typecheck", "knip", "sdk:api", "desktop:version", "config-schema"];
const testSteps = ["test:coverage", "coverage", "coverage:diff"];
const finalSteps = ["build"];

const commands: Record<string, string[]> = {
  "config-schema": ["bun", "scripts/config-schema.ts", "--check"],
};

interface Outcome {
  ok: boolean;
  log: string;
}

async function runStep(step: string): Promise<{ code: number; output: string }> {
  const command = commands[step] ?? ["bun", "run", step];
  const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { code, output: out + err };
}

async function runChain(steps: string[]): Promise<Outcome> {
  let log = "";
  for (const step of steps) {
    const started = Date.now();
    const result = await runStep(step);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    log += `${result.code === 0 ? "ok" : "FAIL"} ${step} (${seconds}s)\n`;
    if (result.code !== 0) return { ok: false, log: `${log}${result.output}` };
  }
  return { ok: true, log };
}

const outcomes = await Promise.all([runChain(staticSteps), runChain(testSteps)]);
for (const outcome of outcomes) process.stdout.write(outcome.log);
if (outcomes.some((outcome) => !outcome.ok)) process.exit(1);

const final = await runChain(finalSteps);
process.stdout.write(final.log);
process.exit(final.ok ? 0 : 1);
