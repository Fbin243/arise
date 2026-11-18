import { chordLabels, sequenceOf } from "../shortcuts";

export function Kbd({ children }: { children: string }) {
  return <kbd className="inline-block min-w-6 border border-line-2 bg-panel-2 px-1.5 py-px text-center text-2xs text-fg">{children}</kbd>;
}

export function KeyCombo({ binding }: { binding: string | null }) {
  if (binding === null) return <span className="text-xs text-dim">Disabled</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {sequenceOf(binding).map((chord, i) => (
        <span key={`${chord}-${String(i)}`} className="inline-flex items-center gap-1">
          {chordLabels(chord).map((part) => (
            <Kbd key={part}>{part}</Kbd>
          ))}
        </span>
      ))}
    </span>
  );
}
