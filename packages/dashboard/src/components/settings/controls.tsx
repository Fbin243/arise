import { Dropdown } from "../Dropdown";
import { ActionLabel } from "../Icon";
import { type ReactNode, useState } from "react";
import { clampTo, parseEntry, stepBy } from "../../stepper";
import { button, field, ghostButton, hint, label, surface } from "../../ui";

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
      className="inline-flex min-h-9 cursor-pointer items-center gap-2.5 border-0 bg-transparent p-0"
    >
      <span
        aria-hidden="true"
        className={`relative inline-block h-6 w-11 shrink-0 border transition-colors duration-150 ${checked ? "border-accent bg-accent" : "border-edge bg-panel-2"}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-4.5 motion-smooth ${checked ? "translate-x-5 bg-accent-ink" : "translate-x-0 bg-muted"}`}
        />
      </span>
      <span aria-hidden="true" className={`inline-flex h-6 w-7 items-center justify-center text-center text-xs leading-none font-semibold ${checked ? "text-accent" : "text-muted"}`}>
        {checked ? "On" : "Off"}
      </span>
    </button>
  );
}

export function Stepper({
  value,
  min,
  max,
  step,
  fallback,
  name,
  unit,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  fallback: number;
  name: string;
  unit: string;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string) => {
    setDraft(null);
    const parsed = parseEntry(text);
    if (parsed !== null) onChange(clampTo(parsed, min, max));
  };
  const move = (direction: 1 | -1) => onChange(stepBy(value, direction, { min, max, step }));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <fieldset className="m-0 inline-flex min-w-0 items-stretch border-0 p-0">
        <legend className="sr-only">{name}</legend>
        <button
          type="button"
          className={`${button} min-w-9 px-0`}
          aria-label={`Decrease ${name}`}
          disabled={value <= min}
          onClick={() => move(-1)}
        >
          <ActionLabel icon="minus" label="Decrease" />
        </button>
        <input
          type="text"
          inputMode="numeric"
          role="spinbutton"
          aria-label={name}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          aria-valuetext={`${value}${unit}`}
          className={`${field} w-20 border-x-0 text-center font-mono`}
          value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setDraft(null);
              move(1);
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setDraft(null);
              move(-1);
            } else if (e.key === "Home") {
              e.preventDefault();
              setDraft(null);
              onChange(min);
            } else if (e.key === "End") {
              e.preventDefault();
              setDraft(null);
              onChange(max);
            } else if (e.key === "Enter") {
              commit(e.currentTarget.value);
            } else if (e.key === "Escape") {
              setDraft(null);
            }
          }}
        />
        <button
          type="button"
          className={`${button} min-w-9 px-0`}
          aria-label={`Increase ${name}`}
          disabled={value >= max}
          onClick={() => move(1)}
        >
          <ActionLabel icon="plus" label="Increase" />
        </button>
      </fieldset>
      <span className="text-md text-muted">{unit}</span>
      <button type="button" className={ghostButton} disabled={value === fallback} onClick={() => onChange(fallback)}>
        <ActionLabel icon="reset" label="Reset" />
      </button>
      <span className={hint}>
        {min}–{max}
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
    <Dropdown
      className="max-w-full"
      label={name}
      value={value}
      options={options}
      onChange={(v) => {
        const next = options.find((o) => o.value === v);
        if (next) onChange(next.value);
      }}
    />
  );
}
