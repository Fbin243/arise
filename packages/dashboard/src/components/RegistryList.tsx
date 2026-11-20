import { useState, type ReactNode } from "react";
import type { EntryView } from "../api-types";
import { field, primaryButton } from "../ui";
import { matchesQuery } from "../filter";
import { EnabledBadge, SourceBadge } from "./Badge";
import { EmptyState, Skeleton } from "./EmptyState";
import { Pager, usePaging } from "./Pager";
import { FilterSelect } from "./Page";

type EntryFilter = "all" | "enabled" | "disabled";
const ENTRY_FILTERS: readonly EntryFilter[] = ["all", "enabled", "disabled"];
const ENTRY_LABELS: Record<EntryFilter, string> = { all: "All", enabled: "Enabled", disabled: "Disabled" };
const entryStates: Record<EntryFilter, (e: EntryView) => boolean> = {
  all: () => true,
  enabled: (e) => e.enabled,
  disabled: (e) => !e.enabled,
};

interface Props {
  title: string;
  noun: string;
  items: EntryView[] | undefined;
  loading: boolean;
  selected: string | null;
  describe?: (entry: EntryView) => string;
  mark?: (entry: EntryView) => ReactNode;
  facet?: Facet;
  onSelect: (id: string) => void;
  onNew: () => void;
}

export interface Facet {
  label: string;
  values: readonly string[];
  names: Record<string, string>;
  of: (entry: EntryView) => string;
}

export function RegistryList({ title, noun, items, loading, selected, describe, mark, facet, onSelect, onNew }: Props) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState<EntryFilter>("all");
  const all = items ?? [];
  const [group, setGroup] = useState("all");
  const shown = all.filter(
    (e) => entryStates[state](e) && (group === "all" || facet?.of(e) === group) && matchesQuery(query, e.id, describe?.(e), e.source),
  );
  const unfiltered = query.trim() === "" && state === "all" && group === "all";
  const paging = usePaging(shown, `${title} list`, `${query}|${state}|${group}`);
  return (
    <section className="flex min-h-0 flex-col gap-3" aria-label={`${title} list`}>
      <div className="flex gap-2">
        <input
          type="search"
          className={`${field} min-w-0 flex-1`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${noun}s`}
          aria-label={`Search ${noun}s`}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="button" className={`${primaryButton} shrink-0`} onClick={onNew}>
          New {noun}
        </button>
      </div>
      {all.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <FilterSelect label="State" value={state} options={ENTRY_FILTERS} labels={ENTRY_LABELS} onChange={setState} />
          {facet && (
            <FilterSelect
              label={facet.label}
              value={group}
              options={["all", ...facet.values]}
              labels={{ all: `Any ${facet.label.toLowerCase()}`, ...facet.names }}
              onChange={setGroup}
            />
          )}
          <span role="status" className="font-mono text-xs text-muted">
            {unfiltered ? `${String(all.length)} total` : `${String(shown.length)} of ${String(all.length)}`}
          </span>
        </div>
      )}
      {loading && <Skeleton />}
      {!loading && shown.length === 0 && <EmptyState title={all.length === 0 ? `No ${noun}s yet` : "No matches"} />}
      {shown.length > 0 && (
        <ul className="m-0 flex list-none flex-col border-t border-line p-0">
          {paging.rows.map((e) => {
            const active = e.id === selected;
            return (
              <li key={e.id}>
                <button
                  type="button"
                  data-nav-item={e.id}
                  data-nav-preview=""
                  aria-current={active ? "true" : undefined}
                  onClick={() => onSelect(e.id)}
                  className={`flex w-full cursor-pointer flex-col gap-1 border-b border-l-2 border-b-line px-3 py-2.5 text-left transition-colors duration-150 ${active ? "border-l-accent bg-accent/8" : "border-l-transparent hover:bg-panel"} ${e.enabled ? "" : "opacity-55"}`}
                >
                  <span className="flex items-center gap-2">
                    {mark?.(e)}
                    <span className={`min-w-0 flex-1 truncate font-medium ${active ? "text-accent" : ""}`} title={e.id}>
                      {e.id}
                    </span>
                    <SourceBadge source={e.source} />
                    {!e.enabled && <EnabledBadge enabled={false} />}
                  </span>
                  {describe && (
                    <span className="truncate font-mono text-2xs text-dim" title={describe(e)}>
                      {describe(e)}
                    </span>
                  )}
                  {e.problems.length > 0 && <span className="text-xs text-bad">{String(e.problems.length)} problem(s)</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Pager {...paging.pager} />
    </section>
  );
}
