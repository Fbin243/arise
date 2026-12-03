import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { ActionLabel, Icon } from "./Icon";
import type { EntryView } from "../api";
import { field, iconButton } from "../ui";
import { matchesQuery } from "../filter";
import { EnabledBadge, SourceBadge } from "./Badge";
import { EmptyState, Skeleton } from "./EmptyState";
import { Reveal } from "./Reveal";
import { Pager, usePaging } from "./Pager";
import { FilterSelect } from "./Page";
import { focusSearchResults } from "../list-nav";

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
  compact?: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
}

export interface Facet {
  label: string;
  values: readonly string[];
  names: Record<string, string>;
  of: (entry: EntryView) => string;
}

function RegistrySearch({ noun, query, onQuery, onNew }: {
  noun: string; query: string; onQuery: (value: string) => void; onNew: () => void;
}) {
  return <div className="flex flex-wrap gap-2">
    <input type="search" className={`${field} min-w-0 flex-[1_1_9rem]`} value={query}
      onChange={(e) => onQuery(e.target.value)} onKeyDown={(e) => {
        if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        focusSearchResults(e.currentTarget);
      }} placeholder={`Search ${noun}s`} aria-label={`Search ${noun}s`} autoComplete="off" spellCheck={false} />
    <button type="button" className="icon-action text-accent enabled:hover:text-accent-hi" onClick={onNew}>
      <ActionLabel icon="filePlus" label={`New ${noun}`} />
    </button>
  </div>;
}

function DescriptionDisclosure({ name, description }: { name: string; description: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return <>
    <button type="button" className={`${iconButton} mr-1 self-center focus-visible:-outline-offset-2`}
      aria-label={`Description for ${name}`} aria-expanded={expanded} aria-controls={expanded ? id : undefined}
      onClick={() => setExpanded((open) => !open)}>
      <Icon name={expanded ? "down" : "right"} />
    </button>
    {expanded && <p id={id} className="col-span-full min-w-0 px-3 pt-1 pb-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap text-muted">
      {description}
    </p>}
  </>;
}

function RegistryRow({ entry, active, compact, description, mark, onSelect }: {
  entry: EntryView; active: boolean; compact: boolean; description?: string; mark?: ReactNode; onSelect: (id: string) => void;
}) {
  const labelId = useId();
  const problemsId = `${labelId}-problems`;
  const hasProblems = entry.problems.length > 0;
  const layout = compact ? "min-w-0 gap-0 py-1 focus-visible:-outline-offset-2" : "gap-1 border-b border-b-line py-2.5";
  return <>
    <button
      type="button"
      data-nav-item={entry.id}
      data-nav-preview=""
      aria-labelledby={compact ? labelId : undefined}
      aria-describedby={compact && hasProblems ? problemsId : undefined}
      aria-current={active ? "true" : undefined}
      onClick={() => onSelect(entry.id)}
      className={`flex w-full cursor-pointer flex-col border-l-2 px-3 text-left transition-colors duration-150 ${layout} ${active ? "border-l-accent bg-accent/8" : "border-l-transparent hover:bg-panel"} ${entry.enabled ? "" : "opacity-55"}`}
    >
      <span id={compact ? labelId : undefined}
        className={`flex min-w-0 max-w-full items-center gap-2 ${compact ? "w-full [&>span:not(.font-medium)]:shrink-0" : ""}`}>
        {mark}
        <span className={`min-w-0 flex-1 truncate font-medium ${active ? "text-accent" : ""}`} title={entry.id}>
          {entry.id}
        </span>
        <SourceBadge source={entry.source} />
        {!entry.enabled && <EnabledBadge enabled={false} />}
      </span>
      {description !== undefined && (
        <span className={`truncate font-mono text-2xs text-dim ${compact ? "w-full min-w-0" : ""}`} title={compact ? undefined : description}
          aria-hidden={compact || undefined} data-page-find-preview={compact ? "" : undefined}>
          {description}
        </span>
      )}
      {hasProblems && <span id={compact ? problemsId : undefined} className="text-xs text-bad">{String(entry.problems.length)} problem(s)</span>}
    </button>
    {compact && description && <DescriptionDisclosure name={entry.id} description={description} />}
  </>;
}

export function RegistryList({ title, noun, items, loading, selected, describe, mark, facet, compact = false, onSelect, onNew }: Props) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState<EntryFilter>("all");
  const all = items ?? [];
  const [group, setGroup] = useState("all");
  const results = useRef<HTMLDivElement>(null);
  const shown = all.filter(
    (e) => entryStates[state](e) && (group === "all" || facet?.of(e) === group) && matchesQuery(query, e.id, describe?.(e), e.source),
  );
  const unfiltered = query.trim() === "" && state === "all" && group === "all";
  const findText = useCallback((entry: EntryView) => [entry.id, describe?.(entry), entry.source, entry.enabled ? "" : "Disabled", ...entry.problems].join("\n"), [describe]);
  const paging = usePaging(shown, `${title} list`, `${query}|${state}|${group}`, findText);
  const resetScroll = () => {
    if (results.current) results.current.scrollTop = 0;
  };
  return (
    <section data-search-scope className="flex min-h-0 min-w-0 flex-col gap-3" aria-label={`${title} list`}>
      <RegistrySearch noun={noun} query={query} onQuery={setQuery} onNew={onNew} />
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
      <Reveal loading={loading} fallback={<Skeleton />} ref={compact ? results : undefined}
        className={compact ? "min-w-0 max-h-[min(28rem,55dvh)] overflow-y-auto *:grid-cols-1" : undefined}>
        {!loading && shown.length === 0 && <EmptyState title={all.length === 0 ? `No ${noun}s yet` : "No matches"} />}
        {shown.length > 0 && (
          <ul ref={paging.findRef} className="m-0 flex list-none flex-col border-t border-line p-0">
            {paging.rows.map((e) => (
              <li key={e.id} {...paging.findProps(e)}
                className={compact ? "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] border-b border-line" : undefined}>
                <RegistryRow entry={e} active={e.id === selected} compact={compact} description={describe?.(e)}
                  mark={mark?.(e)} onSelect={onSelect} />
              </li>
            ))}
          </ul>
        )}
      </Reveal>
      <Pager {...paging.pager} onPage={(page) => {
        if (paging.pager.page !== page) resetScroll();
        paging.pager.onPage(page);
      }} onSize={(size) => {
        resetScroll();
        paging.pager.onSize(size);
      }} />
    </section>
  );
}
