import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Route } from "../router";
import { AriseConversation } from "./AriseConversation";
import { Icon } from "./Icon";
import { ChatWindow } from "./ChatWindow";

function Launcher({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return <button type="button" aria-label={open ? "Hide Arise chat" : "Open Arise chat"} title="Chat with Arise" aria-expanded={open}
    onClick={onToggle}
    className="icon-action arise-chat-launcher fixed right-5 bottom-5 z-30 grid size-13 place-items-center rounded-full bg-accent text-accent-ink">
    <Icon name={open ? "close" : "message"} />
  </button>;
}

export function AriseChat({ route }: { route: Route }) {
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState(false);
  const questId = route.tab === "quests" ? route.id ?? undefined : undefined;
  useEffect(() => {
    const focus = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Arise"]')?.focus();
    const show = () => {
      setStarted(true);
      setOpen(true);
      focus();
    };
    document.addEventListener("arise:open-chat", show);
    return () => document.removeEventListener("arise:open-chat", show);
  }, []);
  useEffect(() => {
    if (open) document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Arise"]')?.focus();
  }, [open]);
  const toggle = () => {
    setStarted(true);
    setOpen(!open);
  };
  return createPortal(<div>
    <Launcher open={open} onToggle={toggle} />
    <ChatWindow open={open} onClose={open ? () => setOpen(false) : undefined}>
      {started && <AriseConversation questId={questId} active={open} />}
    </ChatWindow>
  </div>, document.body);
}
