import { type KeyboardEvent, useId, useRef, useState } from "react";
import { CHAT_COMMANDS, type ChatCommand, parseChatCommand } from "../chat-commands";
import { button, hint, primaryButton, reason } from "../ui";
import { PromptArea } from "./PromptArea";

type SessionCommand = Extract<ChatCommand, { kind: "interrupt" | "stop" }>["kind"];
export type QuestChatNotice = { text: string; error?: boolean };

const summaries = {
  "/help": "Show commands for this Arise chat.",
  "/interrupt": "Interrupt the current Arise turn and keep the session open.",
  "/stop": "Close this Arise chat session.",
};

const commands = CHAT_COMMANDS.flatMap(({ usage }) =>
  usage === "/help" || usage === "/interrupt" || usage === "/stop" ? [{ usage, summary: summaries[usage] }] : [],
);
const help = commands.map(({ usage, summary }) => `${usage} — ${summary}`).join("\n");

interface Props {
  send: (text: string, accepted: () => void) => void;
  control: (command: SessionCommand) => void;
  canSend: boolean;
  controlling: boolean;
  notice: QuestChatNotice | null;
  draft?: { value: string; onChange: (value: string) => void };
  label?: string;
  enterSends?: boolean;
  compact?: boolean;
}

function CommandList({ id, matches, index, select }: {
  id: string; matches: typeof commands; index: number; select: (usage: string) => void;
}) {
  return <div className="rounded-lg border border-line bg-panel p-1">
    <ul id={id} role="listbox" aria-label="Arise chat commands" className="m-0 max-h-40 list-none overflow-y-auto p-0">
      {matches.map(({ usage, summary }, position) =>
        <li key={usage} role="presentation">
          <button id={`${id}-${position}`} type="button" role="option" tabIndex={-1} aria-selected={position === index}
            className="flex w-full cursor-pointer flex-wrap items-baseline gap-x-2 rounded-md px-2 py-1.5 text-left hover:bg-panel-2 aria-selected:bg-accent/15"
            onMouseDown={(event) => event.preventDefault()} onClick={() => select(usage)}>
            <span className="font-mono text-sm text-accent">{usage}</span><span className={hint}>{summary}</span>
          </button>
        </li>)}
    </ul>
    {matches.length === 0 && <p role="status" className={`${hint} px-2 py-1`}>No matching Arise chat commands.</p>}
  </div>;
}

function useCommandMenu(text: string, setText: (text: string) => void) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState<"closed" | "all" | "filter">("closed");
  const [index, setIndex] = useState(0);
  const prefix = /^\/[a-z]*$/i.test(text.trimStart()) ? text.trimStart().toLowerCase() : null;
  const open = mode === "all" || (mode === "filter" && prefix !== null);
  const matches = mode === "all" ? commands : commands.filter(({ usage }) => prefix !== null && usage.startsWith(prefix));
  const id = useId();
  const show = (next: typeof mode) => { setMode(next); setIndex(0); };
  const select = (usage: string) => { setText(usage); show("closed"); area.current?.focus({ preventScroll: true }); };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      show("closed");
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (matches.length === 0) return;
      event.preventDefault();
      const next = index + (event.key === "ArrowDown" ? 1 : -1);
      setIndex((next + matches.length) % matches.length);
      return;
    }
    const match = matches[index];
    if ((event.key === "Enter" || event.key === "Tab") && match) {
      event.preventDefault();
      select(match.usage);
    }
  };
  return { area, open, matches, index, id, show, select, keyDown };
}

export function QuestChatComposer({ send, control, canSend, controlling, notice, draft: controlledDraft, label = "Message arise", enterSends = false, compact = false }: Props) {
  const [localText, setLocalText] = useState("");
  const text = controlledDraft?.value ?? localText;
  const setText = controlledDraft?.onChange ?? setLocalText;
  const latestText = useRef(text);
  latestText.current = text;
  const [local, setLocal] = useState<QuestChatNotice | null>(null);
  const draft = useRef("");
  const menu = useCommandMenu(text, (usage) => {
    if (parseChatCommand(text).kind === "message" && text.trim()) draft.current = text;
    setText(usage);
  });
  const hintId = useId();
  const command = parseChatCommand(text);
  const isControl = command.kind === "interrupt" || command.kind === "stop";
  const disabled = !text.trim() || (isControl && controlling) || (command.kind === "message" && !canSend);
  const submit = () => {
    if (disabled) return;
    menu.show("closed");
    setLocal(null);
    switch (command.kind) {
      case "message":
        send(command.text, () => {
          if (latestText.current !== text) return;
          if (controlledDraft) controlledDraft.onChange("");
          else setLocalText((previous) => previous === text ? "" : previous);
        });
        draft.current = "";
        return;
      case "help":
        setLocal({ text: help });
        break;
      case "interrupt":
      case "stop":
        control(command.kind);
        break;
      case "invalid":
        setLocal({ text: command.error, error: true });
        return;
      case "agent":
      case "delete":
      case "new":
        setLocal({ text: "This command is unavailable in the Arise chat bubble. Use /help to see its commands.", error: true });
        return;
    }
    setText(draft.current);
    draft.current = "";
  };
  const feedback = local ?? notice;
  return <form className="flex flex-col gap-2 border-t border-line p-3"
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) menu.show("closed"); }}
    onSubmit={(event) => { event.preventDefault(); submit(); }}>
    {feedback && <p role={feedback.error ? "alert" : "status"} className={`${reason} whitespace-pre-line ${feedback.error ? "text-bad" : ""}`}>{feedback.text}</p>}
    {menu.open && <CommandList id={menu.id} matches={menu.matches} index={menu.index} select={menu.select} />}
    <PromptArea ref={menu.area} value={text} onChange={(value) => { setText(value); setLocal(null); menu.show("filter"); }}
      onKeyDown={menu.keyDown} aria-autocomplete="list" aria-controls={menu.open ? menu.id : undefined}
      aria-activedescendant={menu.open && menu.matches[menu.index] ? `${menu.id}-${menu.index}` : undefined}
      aria-describedby={hintId} label={label} placeholder="Ask Arise…" rows={2} enterSends={enterSends} submitDisabled={disabled} />
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={button} aria-expanded={menu.open} aria-controls={menu.open ? menu.id : undefined}
        onClick={() => { menu.show(menu.open ? "closed" : "all"); menu.area.current?.focus({ preventScroll: true }); }}>/ Commands</button>
      <span id={hintId} className={`${hint} flex-1`}>Type / for Arise chat commands. {enterSends ? "Enter sends; Shift + Enter adds a line." : "Ctrl or Cmd + Enter to submit."}</span>
      {!compact && <button type="submit" className={primaryButton} disabled={disabled}>{command.kind === "message" ? "Send" : "Run"}</button>}
    </div>
  </form>;
}
