import type { ReactNode } from "react";
import { field, hint, label, surface } from "../../ui";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={`${surface} p-5`} aria-label={title}>
      <h2 className={`${label} -mx-5 -mt-5 mb-1 flex items-center gap-2 border-b border-line px-5 py-2.5`}>
        <span aria-hidden="true" className="size-1.5 bg-accent" />
        {title}
      </h2>
      <div className="flex flex-col">{children}</div>
    </section>
  );
}

export function Row({ name, note, children }: { name: string; note?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,15rem)_minmax(0,1fr)] items-center gap-x-6 gap-y-1.5 border-b border-line py-2.5 last:border-b-0 max-md:grid-cols-1">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-md font-medium wrap-anywhere">{name}</span>
        {note && <span className={hint}>{note}</span>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

export function Toggle({ checked, name, onChange }: { checked: boolean; name: string; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={name}
      onClick={() => onChange(!checked)}
      className="inline-flex min-h-9 cursor-pointer items-center border-0 bg-transparent p-0"
    >
      <span
        aria-hidden="true"
        className={`relative inline-block h-5 w-10 border ${checked ? "border-accent bg-accent/15" : "border-line-2 bg-bg"}`}
      >
        <span className={`absolute top-0.5 size-3.5 ${checked ? "right-0.5 bg-accent" : "left-0.5 bg-dim"}`} />
      </span>
    </button>
  );
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  name,
  unit,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  name: string;
  unit: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <input
        type="range"
        className="min-w-32 flex-1 accent-accent"
        aria-label={name}
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="w-14 shrink-0 text-right font-mono text-md text-fg">
        {value}
        {unit}
      </span>
    </div>
  );
}

export function Select<T extends string>({
  value,
  options,
  name,
  onChange,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  name: string;
  onChange: (value: T) => void;
}) {
  return (
    <select
      className={`${field} max-w-full`}
      aria-label={name}
      value={value}
      onChange={(e) => {
        const next = options.find((o) => o.value === e.target.value);
        if (next) onChange(next.value);
      }}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
