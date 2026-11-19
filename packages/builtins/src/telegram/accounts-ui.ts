import { type AccountsUi, type Options, STRINGS } from "./accounts-common.js";
import { createLoginFlow } from "./accounts-login.js";
import { createModelFlow } from "./accounts-models.js";

export type { AccountsCommand, AccountsUi } from "./accounts-common.js";

export function createAccountsUi(opts: Options): AccountsUi {
  const t = opts.locale === "vi" ? STRINGS.vi : STRINGS.en;
  const models = createModelFlow(opts);
  const login = createLoginFlow(opts, t);

  return {
    async command(command, origin) {
      if (command.kind === "models") await models.show();
      else if (!origin.isPrivate) await opts.send(t.privateOnly);
      else if (command.provider === undefined) await login.show();
      else await login.withArgs(command.provider, command.key, origin);
    },
    async callback(parts, isPrivate) {
      const [kind, a, b] = parts;
      if (kind === undefined) return undefined;
      if (kind !== "lp" && kind !== "lm") return undefined;
      if (!isPrivate) return t.privateOnly;
      return login.callback(kind, a, b);
    },
    text: (text, origin) => login.text(text, origin),
  };
}
