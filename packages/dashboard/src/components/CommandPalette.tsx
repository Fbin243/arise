import { useQueries, useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import type { RegistryKind } from "../api-types";
import { stepIndex } from "../dropdown";
import { itemEntries, staticEntries, visibleEntries, type PaletteEntry, type PaletteItem } from "../palette";
import { useScope } from "../scope";
import { useSettings } from "../settings-store";
import { effectiveBindings } from "../shortcuts";
import type { Tab } from "../router";
import { KeyCombo } from "./Kbd";

const KINDS: { kind: RegistryKind; tab: Tab; noun: string }[] = [
  { kind: "pipelines", tab: "pipelines", noun: "Pipeline" },
  { kind: "bots", tab: "bots", noun: "Bot" },
  { kind: "skills", tab: "skills", noun: "Skill" },
  { kind: "mcps", tab: "mcps", noun: "MCP" },
  { kind: "tools", tab: "tools", noun: "Tool" },
  { kind: "cron", tab: "cron", noun: "Cron job" },
  { kind: "webhooks", tab: "webhooks", noun: "Webhook" },
  { kind: "notifiers", tab: "notifiers", noun: "Notifier" },
];

function useItems(): PaletteItem[] {
  const { scope } = useScope();
  const quests = useQuery({ queryKey: ["quests"], queryFn: api.quests });
  const lists = useQueries({
    queries: KINDS.map((k) => ({
      queryKey: ["registry", "list", k.kind, scope.repo],
      queryFn: () => api.registryList(k.kind, scope.repo),
    })),
  });
  return useMemo(() => {
    const all = quests.data ?? [];
    const scoped = scope.repo === null ? all : all.filter((q) => q.repoId === scope.repo);
    const questItems = scoped.map((q): PaletteItem => ({ tab: "quests", id: q.id, label: q.title, hint: `Quest ${q.stage} ${q.status}` }));
    const registry = KINDS.flatMap((k, i) =>
      (lists[i]?.data?.items ?? []).map((e): PaletteItem => ({ tab: k.tab, id: e.id, label: e.id, hint: k.noun })),
    );
    return [...questItems, ...registry];
  }, [quests.data, lists, scope.repo]);
}

export function CommandPalette({ onClose, onPick }: { onClose: () => void; onPick: (entry: PaletteEntry) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const settings = useSettings();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const items = useItems();
  const fixed = useMemo(() => staticEntries(effectiveBindings(settings.shortcuts)), [settings.shortcuts]);
  const extra = useMemo(() => itemEntries(items), [items]);
  const shown = useMemo(() => visibleEntries(query, fixed, extra), [query, fixed, extra]);
  const index = Math.min(active, Math.max(shown.length - 1, 0));
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);
  const pick = (entry: PaletteEntry | undefined) => {
    if (entry === undefined) return;
    onClose();
    onPick(entry);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      pick(shown[index]);
      return;
    }
    if (["ArrowDown", "ArrowUp"].includes(e.key) || (e.key === "Home" && e.ctrlKey) || (e.key === "End" && e.ctrlKey)) {
      e.preventDefault();
      setActive(stepIndex(e.key, index, shown.length));
    }
  };
  let lastGroup = "";
  return (
    <dialog
      ref={ref}
      aria-label="Command palette"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={onKeyDown}
      className="frame m-auto mt-[12vh] w-[min(36rem,calc(100%-2rem))] overflow-visible border border-accent/50 bg-bg-2 p-0 text-fg backdrop:bg-bg/80"
    >
      <div className="flex flex-col">
        <input
          autoFocus
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-autocomplete="list"
          aria-activedescendant={shown.length > 0 ? `palette-${String(index)}` : undefined}
          aria-label="Go to a page, run an action, or find an item"
          placeholder="Type to search pages, actions, quests, bots…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          className="w-full border-0 border-b border-line bg-transparent px-4 py-3 text-base text-fg outline-none placeholder:text-muted"
        />
        <div id="palette-list" role="listbox" aria-label="Results" tabIndex={-1} className="max-h-[min(24rem,60dvh)] overflow-y-auto p-1">
          {shown.map((entry, i) => {
            const heading = entry.group !== lastGroup;
            lastGroup = entry.group;
            return (
              <Fragment key={entry.key}>
                {heading && (
                  <div
                    aria-hidden="true"
                    className="px-3 pt-2 pb-1 font-display text-2xs font-semibold tracking-[0.16em] text-muted uppercase"
                  >
                    {entry.group}
                  </div>
                )}
                <div
                  id={`palette-${String(i)}`}
                  ref={(el) => {
                    if (i === index) el?.scrollIntoView({ block: "nearest" });
                  }}
                  role="option"
                  aria-selected={i === index}
                  onMouseMove={() => setActive(i)}
                  tabIndex={-1}
                  onClick={() => pick(entry)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") pick(entry);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-md ${i === index ? "bg-panel-2 text-fg outline outline-1 outline-accent" : ""}`}
                >
                  <span className="min-w-0 wrap-anywhere">
                    {entry.label}
                    {entry.hint !== "" && <span className="ml-2 text-xs text-muted">{entry.hint}</span>}
                  </span>
                  {entry.binding !== null && <KeyCombo binding={entry.binding} />}
                </div>
              </Fragment>
            );
          })}
        </div>
        <p role="status" className="m-0 border-t border-line px-4 py-2 text-xs text-muted">
          {shown.length === 0 ? "No matches" : `${String(shown.length)} results · ↑↓ move · Enter select · Esc close`}
        </p>
      </div>
    </dialog>
  );
}
