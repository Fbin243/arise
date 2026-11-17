import type { ReactNode } from "react";

export function PageTitle({ title, blurb, actions }: { title: string; blurb?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {blurb && <p className="mt-1 max-w-[70ch] text-md text-muted">{blurb}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  label,
  onChange,
}: {
  value: T;
  options: readonly T[];
  label: string;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="m-0 inline-flex min-w-0 gap-1 rounded-lg border border-line bg-panel p-1">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={o === value}
          onClick={() => onChange(o)}
          className={`cursor-pointer rounded-md px-2.5 py-1 text-sm capitalize ${o === value ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}
        >
          {o}
        </button>
      ))}
    </fieldset>
  );
}
