import type { Hint } from "../use-shortcuts";
import { KeyCombo } from "./Kbd";

export function WhichKey({ hint }: { hint: Hint[] }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Shortcut continuations"
      className="frame fixed right-4 bottom-4 z-50 max-h-[70dvh] w-[min(22rem,calc(100%-2rem))] overflow-y-auto border border-accent/50 bg-bg-2 p-3 text-fg"
    >
      <ul className="m-0 grid list-none gap-1 p-0">
        {hint.map((h) => (
          <li key={h.chord} className="flex items-center justify-between gap-3 text-md">
            <span className="min-w-0 wrap-anywhere">{h.label}</span>
            <KeyCombo binding={h.chord} />
          </li>
        ))}
      </ul>
    </div>
  );
}
