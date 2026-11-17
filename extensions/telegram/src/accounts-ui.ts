import { type AccountsUi, type Options, STRINGS } from "./accounts-common.js";
import { createLoginFlow } from "./accounts-login.js";
import { createModelFlow } from "./accounts-models.js";

export type { AccountsCommand, AccountsUi } from "./accounts-common.js";

export function createAccountsUi(opts: Options): AccountsUi {
  const t = opts.locale === "vi" ? STRINGS.vi : STRINGS.en;
  const models = createModelFlow(opts, t);
  const login = createLoginFlow(opts, t);

  return {
    async command(command, origin) {
      if (command.kind === "models") await models.show();
      else if (command.kind === "modelReset") await models.reset();
      else if (command.kind === "model") {
        if (command.agent !== undefined && command.model !== undefined) await models.set(command.agent, command.model);
        else await models.settings();
      } else if (!origin.isPrivate) await opts.send(t.privateOnly);
      else if (command.provider === undefined) await login.show();
      else await login.withArgs(command.provider, command.key, origin);
    },
    async callback(parts, isPrivate) {
      const [kind, a, b, c] = parts;
      if (kind === undefined) return undefined;
      const handled = await models.callback(kind, a, b, c);
      if (handled !== undefined) return handled;
      if (kind !== "lp" && kind !== "lm") return undefined;
      if (!isPrivate) return t.privateOnly;
      return login.callback(kind, a, b);
    },
    text: (text, origin) => login.text(text, origin),
  };
}
