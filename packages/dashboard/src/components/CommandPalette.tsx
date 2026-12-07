import { useQueries, useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { api } from "../api";
import type { RegistryKind } from "../api";
import { stepIndex } from "../dropdown";
import { itemEntries, staticEntries, visibleEntries, type PaletteEntry, type PaletteItem } from "../palette";
import { questListOptions } from "../quest-queries";
import { useScope } from "../scope";
import { useSettings } from "../settings-store";
import { effectiveKeymap } from "../keymap";
import type { Tab } from "../router";
import { KeyList } from "./Kbd";
import { useDismissLayer } from "../use-dismiss-layer";
import { usePresenceState } from "./Presence";

const KINDS: { kind: RegistryKind; tab: Tab; noun: string }[] = [
  { kind: "pipelines", tab: "pipelines", noun: "Pipeline" },
  { kind: "agents", tab: "agents", noun: "Agent" },
  { kind: "skills", tab: "skills", noun: "Skill" },
  { kind: "mcps", tab: "mcps", noun: "MCP" },
  { kind: "tools", tab: "tools", noun: "Tool" },
  { kind: "triggers", tab: "triggers", noun: "Trigger" },
  { kind: "cron", tab: "cron", noun: "Cron job" },
  { kind: "webhooks", tab: "webhooks", noun: "Webhook" },
  { kind: "channels", tab: "channels", noun: "Channel" },
];

function useItems(): PaletteItem[] {
  const { scope } = useScope();
  const quests = useQuery(questListOptions);
  const lists = useQueries({
    queries: KINDS.map((k) => ({
      queryKey: ["registry", "list", k.kind, scope.repo],
      queryFn: () => api.registryList(k.kind, scope.repo),
    })),
    combine: combineLists,
  });
  return useMemo(() => {
    const all = quests.data ?? [];
    const scoped = scope.repo === null ? all : all.filter((q) => q.repoId === scope.repo);
    const questItems = scoped.map((q): PaletteItem => ({ tab: "quests", id: q.id, label: q.title, hint: `Quest ${q.stage} ${q.status}` }));
    const registry = KINDS.flatMap((k, i) =>
      (lists[i]?.items ?? []).map((e): PaletteItem => ({ tab: k.tab, id: e.id, label: e.id, hint: k.noun })),
    );
    return [...questItems, ...registry];
  }, [quests.data, lists, scope.repo]);
}

function combineLists(results: readonly { data: Awaited<ReturnType<typeof api.registryList>> | undefined }[]) {
  return results.map((result) => result.data);
}

interface ResultsProps {
  shown: PaletteEntry[];
  index: number;
  results: RefObject<HTMLDivElement | null>;
  setActive: (index: number) => void;
  pick: (entry: PaletteEntry | undefined) => void;
}

interface KeyControls extends ResultsProps {
  search: RefObject<HTMLInputElement | null>;
  dismiss: () => void;
}

function paletteKey(e: KeyboardEvent, controls: KeyControls): void {
  const { search, results, shown, index, pick, setActive, dismiss } = controls;
  if (e.nativeEvent.isComposing) return;
  const editing = e.target instanceof HTMLInputElement;
  if (e.key === "Escape") {
    e.preventDefault();
    dismiss();
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    if (editing) results.current?.focus();
    else pick(shown[index]);
    return;
  }
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  if (!editing && plain && (e.key === "h" || e.key === "/")) {
    e.preventDefault();
    search.current?.focus();
    return;
  }
  if (!editing && plain && e.key === "l") {
    e.preventDefault();
    pick(shown[index]);
    return;
  }
  if (paletteNavigation(e, editing)) {
    e.preventDefault();
    setActive(stepIndex(e.key, index, shown.length));
  }
}

function paletteNavigation(e: KeyboardEvent, editing: boolean): boolean {
  if (["ArrowDown", "ArrowUp"].includes(e.key)) return true;
  if (["Home", "End"].includes(e.key) && e.ctrlKey) return true;
  return !editing && !e.ctrlKey && !e.metaKey && !e.altKey && ["j", "k", "Home", "End"].includes(e.key);
}

function PaletteSearch({ search, query, activeId, onQuery }: {
  search: RefObject<HTMLInputElement | null>; query: string; activeId: string | undefined; onQuery: (query: string) => void;
}) {
  return <input ref={search} type="text" role="combobox" aria-expanded="true" aria-controls="palette-list"
    aria-autocomplete="list" aria-activedescendant={activeId}
    aria-label="Go to a page, run an action, or find an item"
    placeholder="Search full quest IDs, pages, actions, items…"
    value={query} onChange={(e) => onQuery(e.target.value)}
    className="w-full border-0 border-b border-line bg-transparent px-4 py-3 text-base text-fg outline-none placeholder:text-muted" />;
}

function PaletteResults({ shown, index, results, setActive, pick }: ResultsProps) {
  let lastGroup = "";
  return <div ref={results} id="palette-list" role="listbox" aria-label="Results" tabIndex={-1}
    aria-activedescendant={shown.length > 0 ? `palette-${String(index)}` : undefined}
    className="max-h-[min(24rem,60dvh)] overflow-y-auto p-1">
    {shown.map((entry, i) => {
      const heading = entry.group !== lastGroup;
      lastGroup = entry.group;
      const { target } = entry;
      const questId = target.kind === "tab" && target.tab === "quests" ? target.id : null;
      return <Fragment key={entry.key}>
        {heading && <div aria-hidden="true" className="px-3 pt-2 pb-1 font-display text-2xs font-semibold tracking-[0.16em] text-muted uppercase">{entry.group}</div>}
        <div id={`palette-${String(i)}`} ref={(el) => { if (i === index) el?.scrollIntoView({ block: "nearest" }); }}
          role="option" aria-selected={i === index} onMouseMove={() => setActive(i)} tabIndex={-1}
          onClick={() => pick(entry)} onFocus={() => setActive(i)}
          className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-md ${i === index ? "bg-panel-2 text-fg outline outline-1 outline-accent" : ""}`}>
          <span className="min-w-0 wrap-anywhere">{entry.label}
            {entry.hint !== "" && <span className="ml-2 text-xs text-muted">{entry.hint}</span>}
            {questId !== null && <span className="block wrap-anywhere text-xs text-muted">{questId}</span>}
          </span>
          {entry.keys.length > 0 && <KeyList keys={entry.keys} />}
        </div>
      </Fragment>;
    })}
  </div>;
}

export function CommandPalette({ returnFocus, onClose, onPick }: {
  returnFocus?: HTMLElement | null;
  onClose: () => void;
  onPick: (entry: PaletteEntry) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const state = usePresenceState();
  useDismissLayer(state === "open", ref, onClose);
  const settings = useSettings();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const items = useItems();
  const fixed = useMemo(() => staticEntries(effectiveKeymap(settings.keymap)), [settings.keymap]);
  const extra = useMemo(() => itemEntries(items), [items]);
  const shown = useMemo(() => visibleEntries(query, fixed, extra), [query, fixed, extra]);
  const index = Math.min(active, Math.max(shown.length - 1, 0));
  useEffect(() => {
    if (state !== "open") return;
    const el = ref.current;
    if (el && !el.open) el.showModal();
    search.current?.focus();
  }, [state]);
  useEffect(() => {
    const el = ref.current;
    return () => el?.close();
  }, []);
  const dismiss = () => {
    ref.current?.close();
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    onClose();
  };
  const pick = (entry: PaletteEntry | undefined) => {
    if (entry === undefined) return;
    if (entry.target.kind === "command" && entry.target.command === "newQuest") ref.current?.close();
    onClose();
    onPick(entry);
  };
  const controls = { search, results, shown, index, pick, setActive, dismiss };
  return (
    <dialog
      ref={ref}
      aria-label="Command palette"
      data-state={state}
      inert={state === "closed"}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onKeyDown={(e) => paletteKey(e, controls)}
      className="frame motion-modal m-auto mt-[12vh] w-[min(36rem,calc(100%-2rem))] overflow-visible border border-accent/50 bg-bg-2 p-0 text-fg backdrop:bg-bg/80"
    >
      <div className="flex flex-col">
        <PaletteSearch search={search} query={query} activeId={shown.length > 0 ? `palette-${String(index)}` : undefined}
          onQuery={(next) => { setQuery(next); setActive(0); }} />
        <PaletteResults {...controls} />
        <p role="status" className="m-0 border-t border-line px-4 py-2 text-xs text-muted">
          {shown.length === 0 ? "No matches" : `${String(shown.length)} results · Enter to leave search · j/k or ↑↓ move · Enter/l select · h edit · Esc close`}
        </p>
      </div>
    </dialog>
  );
}
