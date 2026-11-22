# P11 guardrail contract gap reproduction

Historical diagnostic recorded before the approved resolver seam. It no longer reproduces the original lookup errors on the current WIP; current real-script regression tests live in `packages/server/src/packs/resolve.test.ts`. The command ran from the repository root, using only temporary local git repositories and an in-memory store. No real scripts or providers ran. It is not an acceptance test.

```sh
PATH="/Users/lap15223/.bun/bin:$PATH" bun --eval '
import { join } from "node:path";
import { makeFakePorts } from "./packages/core/src/index.ts";
import { QuestService, createEnv } from "./packages/server/src/index.ts";
import { fixture, remote, install, manifestText } from "./packages/server/src/packs/test-support.ts";
const f = fixture();
const files = {
  "arise-pack.yaml": manifestText({
    id: "acme/guarded",
    exports: { pipelines: ["full", "short"], guardrails: ["allow"] }
  }),
  "guardrails/allow.yaml": "points: [beforeStep]\nrun: scripts/allow.py\n",
  "scripts/allow.py": "print(\"{\\\"decision\\\":\\\"allow\\\"}\")\n"
};
for (const [pipeline, ref] of [["full", "acme/guarded:allow"], ["short", "allow"]]) {
  files[`pipelines/${pipeline}.yaml`] = `guardrails: [${ref}]\nsteps:\n  - id: emit\n    uses: script\n    with: { shell: echo }\n`;
}
remote(f, "acme/guarded", [{ tag: "v1.0.0", files }]);
await install(f, "github:acme/guarded@v1.0.0");
const fake = makeFakePorts();
const engine = new QuestService({
  dbPath: ":memory:",
  ports: fake.ports,
  stopFile: join(f.root, "STOP"),
  home: f.home,
  env: createEnv({}),
  runtimes: () => fake.runtimeRegistry
});
try {
  engine.config.loadRepos();
  process.stdout.write(JSON.stringify({ reloadProblems: engine.reloadAll() }) + "\n");
  for (const pipeline of ["full", "short"]) {
    const id = await engine.commands.start(null, "test", { pipeline });
    await engine.config.base.dispatcher.idle();
    process.stdout.write(JSON.stringify({
      pipeline,
      completed: engine.store.quests.must(id).completed,
      steps: engine.store.steps.list(id).map(s => ({
        step: s.step_id, status: s.status, detail: s.detail
      }))
    }) + "\n");
  }
} finally {
  engine.close();
}
'
```

Observed on `02a61d4` plus the preserved P11 WIP:

```json
{"reloadProblems":[]}
{"pipeline":"full","completed":0,"steps":[{"step":"emit","status":"fail","detail":"invalid guardrail id acme/guarded:allow"}]}
{"pipeline":"short","completed":0,"steps":[{"step":"emit","status":"fail","detail":"unknown guardrail allow"}]}
```

Expected after resolving the contract: both pipelines resolve the installed guardrail and execute its decision using the pack script root. A server-side script runner wrapper cannot help: core fails before invoking it.
