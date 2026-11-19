import { providersOf, type Options } from "./accounts-common.js";

export interface ModelFlow {
  show(): Promise<void>;
}

export function createModelFlow(opts: Options): ModelFlow {
  const { accounts, send } = opts;
  return {
    async show() {
      const models = await accounts.models();
      const lines = providersOf(models).map((p) => {
        const refs = models.filter((m) => m.provider === p).map((m) => `- \`${m.ref}\``);
        return [`**${p}**`, ...refs].join("\n");
      });
      await send(lines.length === 0 ? "no models" : lines.join("\n\n"));
    },
  };
}
