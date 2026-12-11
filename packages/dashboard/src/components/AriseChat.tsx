import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Route } from "../router";
import { AriseConversation } from "./AriseConversation";
import { Icon } from "./Icon";
import { ChatWindow } from "./ChatWindow";

function Launcher({ ref, onOpen }: { ref: RefObject<HTMLButtonElement | null>; onOpen: () => void }) {
  return <button ref={ref} type="button" aria-label="Open Arise chat" title="Chat with Arise" aria-expanded={false}
    onClick={onOpen}
    className="icon-action arise-chat-launcher fixed right-5 bottom-5 z-30 grid size-13 place-items-center rounded-full bg-accent text-accent-ink">
    <Icon name="message" />
  </button>;
}

export function AriseChat({ route }: { route: Route }) {
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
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
    else if (started) launcher.current?.focus();
  }, [open, started]);
  const show = () => {
    setStarted(true);
    setOpen(true);
  };
  return createPortal(<div>
    {!open && <Launcher ref={launcher} onOpen={show} />}
    <ChatWindow open={open} onClose={open ? () => setOpen(false) : undefined}>
      {started && <AriseConversation questId={questId} active={open} />}
    </ChatWindow>
  </div>, document.body);
}
