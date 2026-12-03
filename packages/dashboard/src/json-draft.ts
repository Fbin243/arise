import { useMemo, useState } from "react";

interface Draft {
  base: string;
  text: string;
  awaiting?: string;
}

export function syncJsonDraft(draft: Draft, source: string): Draft {
  if (source === draft.awaiting) return draft;
  if (draft.awaiting === undefined && source === draft.base) return draft;
  if (draft.text !== draft.base && draft.text !== source) {
    return draft.awaiting === undefined ? draft : { base: draft.base, text: draft.text };
  }
  return { base: source, text: source };
}

export function useJsonDraft(value: unknown) {
  const source = useMemo(() => JSON.stringify(value, null, 2) ?? "", [value]);
  const [draft, setDraft] = useState<Draft>(() => ({ base: source, text: source }));
  const current = syncJsonDraft(draft, source);
  if (current !== draft) setDraft(current);
  return {
    text: current.text,
    changed: current.awaiting === undefined && current.base !== source,
    dirty: current.text !== current.base,
    discard: () => setDraft({ ...current, text: current.base }),
    acknowledge: (text: string) => setDraft(text === source ? { base: text, text } : { base: text, text, awaiting: source }),
    setText: (text: string) => setDraft((previous) => ({ ...previous, text })),
  };
}
