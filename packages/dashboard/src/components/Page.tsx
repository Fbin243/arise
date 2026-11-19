import type { ReactNode } from "react";
import { field, iconButton, tab, tabOff, tabOn, tabs } from "../ui";

export function PageTitle({ title, blurb, actions }: { title: string; blurb?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end gap-x-6 gap-y-3 border-b border-line pb-4">
      <div className="min-w-0 flex-[1_1_16rem]">
        <h1 className="font-display text-3xl leading-none font-bold tracking-[0.04em] wrap-anywhere uppercase">{title}</h1>
        {blurb && <p className="mt-2.5 max-w-[72ch] text-md wrap-anywhere text-muted">{blurb}</p>}
      </div>
      {actions && <div className="max-w-full min-w-0 max-sm:w-full">{actions}</div>}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  label,
  labels,
  onChange,
}: {
  value: T;
  options: readonly T[];
  label: string;
  labels?: Record<T, string>;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className={`m-0 p-0 ${tabs}`}>
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={o === value}
          onClick={() => onChange(o)}
          className={`${tab} ${o === value ? tabOn : tabOff}`}
        >
          {labels?.[o] ?? o}
        </button>
      ))}
    </fieldset>
  );
}

export function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className={iconButton} onClick={onClick} aria-label={label}>
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
        <path d="M1 1 L11 11 M11 1 L1 11" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </button>
  );
}

export function FilterSelect<T extends string>({
  value,
  options,
  label,
  labels,
  onChange,
}: {
  value: T;
  options: readonly T[];
  label: string;
  labels?: Record<T, string>;
  onChange: (v: T) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-muted">
      <span className="shrink-0">{label}</span>
      <select
        className={`${field} w-auto max-w-full`}
        value={value}
        onChange={(e) => {
          const next = options.find((o) => o === e.target.value);
          if (next !== undefined) onChange(next);
        }}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {labels?.[o] ?? o}
          </option>
        ))}
      </select>
    </label>
  );
}
