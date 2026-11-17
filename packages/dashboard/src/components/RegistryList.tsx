import { useState, type ReactNode } from "react";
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
  mark?: (entry: EntryView) => ReactNode;
  onSelect: (id: string) => void;
  onNew: () => void;
}

export function RegistryList({ title, noun, items, loading, selected, describe, mark, onSelect, onNew }: Props) {
  const [query, setQuery] = useState("");
  const shown = (items ?? []).filter((e) => e.id.toLowerCase().includes(query.toLowerCase()));
  return (
    <section className="flex min-h-0 flex-col gap-3" aria-label={`${title} list`}>
      <div className="flex gap-2">
        <input
          className={`${field} min-w-0 flex-1`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Filter ${noun}s`}
          aria-label={`Filter ${noun}s`}
        />
        <button type="button" className={`${primaryButton} shrink-0`} onClick={onNew}>
          New {noun}
        </button>
      </div>
      {loading && <Skeleton />}
      {!loading && shown.length === 0 && <EmptyState title={query === "" ? `No ${noun}s yet` : "No matches"} />}
      {shown.length > 0 && (
        <ul className="m-0 flex list-none flex-col border-t border-line p-0">
          {shown.map((e) => {
            const active = e.id === selected;
            return (
              <li key={e.id}>
                <button
                  type="button"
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
    </section>
  );
}
