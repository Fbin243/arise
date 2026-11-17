import { useState } from "react";
import type { EntryView } from "../apiTypes";
import { field, primaryButton } from "../ui";
import { EnabledBadge, SourceBadge } from "./Badge";
import { EmptyState, Skeleton } from "./EmptyState";

interface Props {
  title: string;
  noun: string;
  items: EntryView[] | undefined;
  loading: boolean;
  selected: string | null;
  describe?: (entry: EntryView) => string;
  onSelect: (id: string) => void;
  onNew: () => void;
}

export function RegistryList({ title, noun, items, loading, selected, describe, onSelect, onNew }: Props) {
  const [query, setQuery] = useState("");
  const shown = (items ?? []).filter((e) => e.id.toLowerCase().includes(query.toLowerCase()));
  return (
    <section className="flex min-h-0 flex-col gap-3" aria-label={`${title} list`}>
      <div className="flex gap-2">
        <input
          className={`${field} min-w-0 flex-1`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Filter ${title.toLowerCase()}`}
          aria-label={`Filter ${title.toLowerCase()}`}
        />
        <button type="button" className={primaryButton} onClick={onNew}>
          New {noun}
        </button>
      </div>
      {loading && <Skeleton />}
      {!loading && shown.length === 0 && (
        <EmptyState
          title={query === "" ? `No ${title.toLowerCase()} yet` : "No matches"}
          hint={
            query === "" ? `Create the first ${noun}. It is written under your user or project .arise folder.` : "Try a different filter."
          }
        />
      )}
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {shown.map((e) => {
          const active = e.id === selected;
          return (
            <li key={e.id}>
              <button
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={() => onSelect(e.id)}
                className={`flex w-full cursor-pointer flex-col gap-1 rounded-card border border-l-3 px-3 py-2.5 text-left transition-colors ${active ? "border-accent bg-panel-2" : "border-line border-l-line-2 bg-panel hover:bg-panel-2"} ${e.enabled ? "" : "opacity-60"}`}
              >
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-semibold">{e.id}</span>
                  <SourceBadge source={e.source} />
                  {!e.enabled && <EnabledBadge enabled={false} />}
                </span>
                {describe && <span className="truncate text-xs text-muted">{describe(e)}</span>}
                {e.problems.length > 0 && <span className="text-xs text-bad">{String(e.problems.length)} problem(s)</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
