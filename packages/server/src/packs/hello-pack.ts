import { manifestText } from "./test-support.js";

export const SAY_SCRIPT = [
  "const input = JSON.parse(await Bun.stdin.text());",
  "const config = JSON.parse(process.env.ARISE_PACK_CONFIG ?? '{}');",
  "console.log(JSON.stringify({",
  "  outcome: 'success',",
  "  outputs: { greeting: ['hello', input.params.name].join(' '), pack: process.env.ARISE_PACK_ID, queue: config.queue ?? '' },",
  "}));",
].join("\n");

export const FILTER_SCRIPT = [
  "const input = JSON.parse(await Bun.stdin.text());",
  "console.log(JSON.stringify({ payload: { ...input.event, filtered: true } }));",
].join("\n");

export function helloFiles(over: Record<string, unknown> = {}): Record<string, string> {
  return {
    "arise-pack.yaml": manifestText({
      config: { type: "object", properties: { queue: { type: "string", default: "support" } }, additionalProperties: false },
      ...over,
    }),
    "actions/hello.say.yaml": [
      "description: say hello",
      "run: scripts/say.ts",
      "with: { type: object, required: [name], properties: { name: { type: string } } }",
      "outputs: { type: object, required: [greeting], properties: { greeting: { type: string }, pack: { type: string }, queue: { type: string } } }",
    ].join("\n"),
    "scripts/say.ts": SAY_SCRIPT,
    "scripts/filter.ts": FILTER_SCRIPT,
    "pipelines/greet.yaml": [
      "description: greet someone",
      "steps:",
      "  - id: say",
      "    uses: hello.say",
      "    with: { name: '{{ facts.who }}' }",
    ].join("\n"),
    "triggers/greet-on-event.yaml": [
      "when: [custom.hello.requested]",
      "filter: scripts/filter.ts",
      "then:",
      "  uses: pipeline.start",
      "  with: { pipeline: greet, prompt: hello, facts: { who: '{{ event.who }}' } }",
    ].join("\n"),
    "README.md": "hello pack\n",
  };
}
