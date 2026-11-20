import { InlineKeyboard } from "grammy";
import type { ClientControl } from "@arise/sdk";
import { parseWorktreeList } from "./worktree-format.js";

export interface WorktreeUi {
  list(id: string): Promise<void>;
  switchTo(id: string, target: string): Promise<void>;
  callback(parts: string[]): Promise<string | undefined>;
}

export interface WorktreeUiDeps {
  control: Pick<ClientControl, "workdirs" | "switchWorkdir">;
  confirmLabel: string;
  send(text: string, markup?: InlineKeyboard): Promise<void>;
}

const MAX_BUTTON = 48;

export function createWorktreeUi(deps: WorktreeUiDeps): WorktreeUi {
  const pending = new Map<string, string>();
  let seq = 0;

  async function apply(id: string, target: string, confirm: boolean): Promise<void> {
    const result = await deps.control.switchWorkdir(id, target, confirm);
    if (!result.needsConfirm) {
      await deps.send(`[${id}] ${result.text}`);
      return;
    }
    seq += 1;
    pending.set(`${id}:${String(seq)}`, target);
    const markup = new InlineKeyboard().text(deps.confirmLabel, `wtc:${id}:${String(seq)}`);
    await deps.send(`[${id}] ${target}\n${result.text}`, markup);
  }

  async function pick(id: string, index: number): Promise<string> {
    const entry = parseWorktreeList(await deps.control.workdirs(id)).find((w) => w.index === index);
    if (entry === undefined || entry.current) return "expired";
    await apply(id, entry.name, false);
    return "";
  }

  async function confirmed(id: string, key: string): Promise<string> {
    const target = pending.get(`${id}:${key}`);
    if (target === undefined) return "expired";
    pending.delete(`${id}:${key}`);
    await apply(id, target, true);
    return "";
  }

  return {
    async list(id) {
      const text = await deps.control.workdirs(id);
      const markup = new InlineKeyboard();
      for (const w of parseWorktreeList(text)) {
        if (!w.current) markup.text(w.name.slice(0, MAX_BUTTON), `wt:${id}:${String(w.index)}`).row();
      }
      await deps.send(text, markup);
    },
    async switchTo(id, target) {
      await apply(id, target, false);
    },
    async callback(parts) {
      const [kind, id, value] = parts;
      if (id === undefined || value === undefined) return;
      if (kind === "wt") return await pick(id, Number(value));
      return kind === "wtc" ? await confirmed(id, value) : undefined;
    },
  };
}
