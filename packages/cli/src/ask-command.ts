import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";

export function askCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "ask", description: "Ask another agent for bounded advice through the daemon" },
    args: {
      agent: { type: "positional", required: true, description: "recipient agent" },
      quest: { type: "string", required: true, description: "calling quest id" },
      message: { type: "string", required: true, description: "question and relevant context" },
      key: { type: "string", required: true, description: "stable request key; reuse to recover a request" },
      wait: { type: "boolean", default: true, description: "wait up to three minutes for the answer" },
    },
    async run({ args }) {
      const result = await client.ask({ quest: args.quest, agent: args.agent, message: args.message, key: args.key });
      if (!args.wait) {
        console.log(JSON.stringify(result));
        return;
      }
      const until = Date.now() + 180_000;
      while (Date.now() < until) {
        const answer = await client.dialogueAnswer(result.id);
        if (answer.state !== "pending") {
          console.log(JSON.stringify(answer));
          if (answer.state === "blocked") process.exitCode = 1;
          return;
        }
        await Bun.sleep(1000);
      }
      throw new Error(`consultation ${result.id} is still pending; reuse the same --key to retrieve it`);
    },
  });
}
