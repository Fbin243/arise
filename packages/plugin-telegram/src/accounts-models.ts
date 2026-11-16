import { InlineKeyboard } from "grammy";
import { ALL_AGENTS } from "@arise/core";
import { MAX_MODEL_BUTTONS, providersOf, sorted, type Options, type Strings } from "./accounts-common.js";

export interface ModelFlow {
  show(): Promise<void>;
  settings(): Promise<void>;
  reset(): Promise<void>;
  set(agent: string, model: string): Promise<void>;
  callback(kind: string, a: string | undefined, b: string | undefined, c: string | undefined): Promise<string | undefined>;
}

export function createModelFlow(opts: Options, t: Strings): ModelFlow {
  const { accounts, send } = opts;
  const settingsText = (): string =>
    accounts
      .modelSettings()
      .map((s) => `${s.overridden ? "✏️" : "▫️"} **${s.agent}** (${s.role}): \`${s.model}\``)
      .join("\n");

  const agentKeyboard = (): InlineKeyboard => {
    const kb = new InlineKeyboard();
    for (const s of accounts.modelSettings()) kb.text(s.agent, `ma:${s.agent}`);
    kb.row().text(t.allAgents, `ma:${ALL_AGENTS}`).text(t.reset, "mr");
    return kb;
  };

  const showModels = async (): Promise<void> => {
    const models = await accounts.models();
    const lines = providersOf(models).map((p) => {
      const refs = models.filter((m) => m.provider === p).map((m) => `- \`${m.ref}\``);
      return [`**${p}**`, ...refs].join("\n");
    });
    await send(lines.length === 0 ? "no models" : lines.join("\n\n"));
  };

  const modelProviders = async (agent: string): Promise<void> => {
    const providers = providersOf(await accounts.models());
    const kb = new InlineKeyboard();
    providers.forEach((p, index) => kb.text(p, `mv:${agent}:${String(index)}`).row());
    await send(`${t.pickProvider} (${agent})`, kb);
  };

  const modelChoices = async (agent: string, providerIndex: number): Promise<void> => {
    const models = await accounts.models();
    const provider = providersOf(models)[providerIndex];
    const list = sorted(
      models.filter((m) => m.provider === provider),
      (m) => m.ref,
    ).slice(0, MAX_MODEL_BUTTONS);
    const kb = new InlineKeyboard();
    list.forEach((m, index) => kb.text(m.name, `mm:${agent}:${String(providerIndex)}:${String(index)}`).row());
    await send(`${t.pickModel} (${agent})`, kb);
  };

  const applyModel = async (agent: string, providerIndex: number, modelIndex: number): Promise<string> => {
    const models = await accounts.models();
    const provider = providersOf(models)[providerIndex];
    const list = sorted(
      models.filter((m) => m.provider === provider),
      (m) => m.ref,
    );
    const choice = list[modelIndex];
    if (choice === undefined) return t.expired;
    const message = await accounts.setModel(agent, choice.ref);
    await send(`${message}\n${settingsText()}`);
    return choice.ref;
  };

  return {
    show: showModels,
    async settings() {
      await send(`${settingsText()}\n\n${t.pickAgent}`, agentKeyboard());
    },
    async reset() {
      await send(accounts.resetModels());
    },
    async set(agent, model) {
      await send(await accounts.setModel(agent, model));
    },
    async callback(kind, a, b, c) {
      if (kind === "ma" && a !== undefined) {
        await modelProviders(a);
        return a;
      }
      if (kind === "mv" && a !== undefined && b !== undefined) {
        await modelChoices(a, Number(b));
        return "";
      }
      if (kind === "mm" && a !== undefined && b !== undefined && c !== undefined) return applyModel(a, Number(b), Number(c));
      if (kind === "mr") {
        await send(accounts.resetModels());
        return "";
      }
      return undefined;
    },
  };
}
