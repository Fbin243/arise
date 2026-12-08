import { useState } from "react";
import { createPortal } from "react-dom";
import type { QuestDetail } from "../api";
import { StepChat } from "../StepChat";
import { QuestDoctor } from "./QuestDoctor";
import { Icon } from "./Icon";
import { tab, tabOff, tabOn, tabs } from "../ui";

type Mode = "agent" | "diagnose";

const modes: { id: Mode; label: string }[] = [
  { id: "agent", label: "Agent" },
  { id: "diagnose", label: "Diagnose" },
];

function Launcher({ open, stuck, onToggle }: { open: boolean; stuck: number; onToggle: () => void }) {
  const label = stuck > 0 ? `Quest chat · ${stuck} stuck finding${stuck === 1 ? "" : "s"}` : "Quest chat";
  return <button type="button" aria-label={open ? "Hide quest chat" : "Open quest chat"} title={label} aria-expanded={open}
    onClick={onToggle}
    className="fixed right-5 bottom-5 z-30 grid size-13 cursor-pointer place-items-center rounded-full border border-accent bg-accent text-accent-ink shadow-xl transition-transform duration-150 ease-sys hover:scale-105 hover:bg-accent-hi">
    <Icon name={open ? "close" : "message"} />
    {stuck > 0 && !open && <span aria-hidden="true" className="absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full border-2 border-bg bg-bad px-1 font-mono text-3xs text-fg">{stuck}</span>}
  </button>;
}

export function QuestChat({ quest }: { quest: QuestDetail }) {
  const stuck = quest.doctor?.stuck.length ?? 0;
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>(stuck > 0 ? "diagnose" : "agent");
  return createPortal(<div>
    <Launcher open={open} stuck={stuck} onToggle={() => setOpen(!open)} />
    <section role="dialog" aria-modal="false" aria-label="Quest chat" hidden={!open}
      className="fixed right-5 bottom-22 z-30 flex h-[min(40rem,calc(100dvh-8rem))] w-[min(30rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-xl border border-line-2 bg-bg-2 text-fg shadow-2xl">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <div role="tablist" aria-label="Chat mode" className={tabs}>
          {modes.map((item) => <button key={item.id} type="button" role="tab" aria-selected={mode === item.id}
            className={`${tab} ${mode === item.id ? tabOn : tabOff}`} onClick={() => setMode(item.id)}>
            {item.label}{item.id === "diagnose" && stuck > 0 && <span className="ml-1.5 text-bad">●</span>}
          </button>)}
        </div>
        <span className="min-w-0 flex-1 truncate text-right font-mono text-2xs text-dim">{quest.id}</span>
        {open && <button type="button" aria-label="Close quest chat" className="px-2 py-1 text-xs text-muted hover:text-accent" onClick={() => setOpen(false)}>
          <Icon name="minus" />
        </button>}
      </header>
      <div className={mode === "agent" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <StepChat id={quest.id} terminal={quest.lane === "done"} active={open && mode === "agent"} />
      </div>
      <div className={mode === "diagnose" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <QuestDoctor quest={quest} active={open && mode === "diagnose"} />
      </div>
    </section>
  </div>, document.body);
}
