import { useId, type ReactNode } from "react";
import { RefreshNotice } from "../refresh-guard";
import { Dropdown } from "./Dropdown";
import { Icon } from "./Icon";
import { iconButton, tab, tabOff, tabOn, tabs } from "../ui";

export function PageLayout({ children }: { children: ReactNode }) {
  return <div data-page-layout="" className="grid min-w-0 gap-5">{children}</div>;
}

export function PageTitle({ title, blurb, actions }: { title: string; blurb?: string; actions?: ReactNode }) {
  return (
    <>
      <div data-page-title="" className="flex min-w-0 flex-wrap items-end gap-x-6 gap-y-3 border-b border-line pb-4 [&:not(:has(+[data-refresh-notice]))]:mb-5">
        <div className="min-w-0 flex-[1_1_16rem]">
          <h1 className="font-display text-2xl leading-tight font-bold tracking-[0.04em] wrap-anywhere uppercase sm:text-3xl">{title}</h1>
          {blurb && <p className="mt-2.5 max-w-[72ch] text-md wrap-anywhere text-muted">{blurb}</p>}
        </div>
        {actions && <div className="max-w-full min-w-0 max-sm:w-full">{actions}</div>}
      </div>
      <RefreshNotice />
    </>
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
  const name = useId();
  return (
    <fieldset className={`m-0 p-0 ${tabs}`}>
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label
          key={o}
          className={`${tab} cursor-pointer has-focus-visible:outline-1 has-focus-visible:-outline-offset-1 has-focus-visible:outline-accent ${o === value ? tabOn : tabOff}`}
        >
          <input type="radio" name={name} value={o} checked={o === value} onChange={() => onChange(o)} className="sr-only" />
          {labels?.[o] ?? o}
        </label>
      ))}
    </fieldset>
  );
}

export function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" data-back="" data-shortcut-action="close" className={iconButton} onClick={onClick} aria-label={label} title={label}>
      <Icon name="close" />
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
    <div className="flex items-center gap-2 text-xs text-muted">
      <span aria-hidden="true" className="shrink-0">
        {label}
      </span>
      <Dropdown
        label={label}
        value={value}
        options={options.map((o) => ({ value: o, label: labels?.[o] ?? o }))}
        onChange={(v) => {
          const next = options.find((o) => o === v);
          if (next !== undefined) onChange(next);
        }}
      />
    </div>
  );
}
