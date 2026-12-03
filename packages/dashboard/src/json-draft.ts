import { useMemo, useState } from "react";

interface Draft {
  base: string;
  text: string;
}

export function syncJsonDraft(draft: Draft, source: string): Draft {
  if (source === draft.base || (draft.text !== draft.base && draft.text !== source)) return draft;
  return { base: source, text: source };
}

export function useJsonDraft(value: unknown) {
  const source = useMemo(() => JSON.stringify(value, null, 2) ?? "", [value]);
  const [draft, setDraft] = useState<Draft>(() => ({ base: source, text: source }));
  const current = syncJsonDraft(draft, source);
  if (current !== draft) setDraft(current);
  return {
    text: current.text,
    changed: current.base !== source,
    dirty: current.text !== current.base,
    discard: () => setDraft({ base: source, text: source }),
    acknowledge: (text: string) => setDraft({ base: text, text }),
    setText: (text: string) => setDraft((previous) => ({ ...previous, text })),
  };
}
