import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { chordLabels, chordOf, MAX_SEQUENCE } from "../../shortcuts";
import { KeyCombo } from "../Kbd";

const IDLE_MS = 900;

interface Props {
  binding: string | null;
  name: string;
  onCommit: (binding: string) => void;
}

export function ShortcutRecorder({ binding, name, onCommit }: Props) {
  const [chords, setChords] = useState<string[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const finish = (list: string[]) => {
    clear();
    setChords(null);
    if (list.length > 0) onCommit(list.join(" "));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (chords === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      clear();
      setChords(null);
      return;
    }
    const chord = chordOf(event.nativeEvent);
    if (chord === null) return;
    const next = [...chords, chord];
    setChords(next);
    clear();
    if (next.length >= MAX_SEQUENCE) finish(next);
    else timer.current = setTimeout(() => finish(next), IDLE_MS);
  };
  const recording = chords !== null;
  return (
    <button
      type="button"
      data-capture={recording ? "true" : undefined}
      aria-label={`Rebind ${name}`}
      onClick={() => setChords([])}
      onKeyDown={onKeyDown}
      onBlur={() => {
        clear();
        setChords(null);
      }}
      className={`inline-flex min-h-9 min-w-40 cursor-pointer items-center border px-3 py-1 text-left ${recording ? "border-accent bg-bg" : "border-line-2 bg-panel-2 hover:border-accent"}`}
    >
      {recording ? (
        <span className="text-xs text-accent">
          {chords.length === 0 ? "Press keys…" : chords.map((c) => chordLabels(c).join("+")).join(" ")}
        </span>
      ) : (
        <KeyCombo binding={binding} />
      )}
    </button>
  );
}
