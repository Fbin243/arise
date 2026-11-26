import type { ReactNode } from "react";
import { field } from "../ui";
import { focusSearchResults } from "../list-nav";

interface Props {
  query: string;
  onQuery: (value: string) => void;
  label: string;
  placeholder?: string;
  shown: number;
  total: number;
  children?: ReactNode;
}

export function FilterBar({ query, onQuery, label, placeholder, shown, total, children }: Props) {
  const filtered = query.trim() !== "" || shown !== total;
  return (
    <search className="flex flex-wrap items-center gap-2" aria-label={label}>
      <input
        type="search"
        className={`${field} min-w-0 flex-1 basis-56`}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          focusSearchResults(e.currentTarget);
        }}
        placeholder={placeholder ?? label}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
      />
      {children}
      <span role="status" className="font-mono text-xs text-muted">
        {filtered ? `${String(shown)} of ${String(total)}` : `${String(total)} total`}
      </span>
    </search>
  );
}
