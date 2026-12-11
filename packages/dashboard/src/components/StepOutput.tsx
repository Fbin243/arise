import { memo, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { ghostButton } from "../ui";
import { useFindDocuments } from "../page-find-index";
import type { TextMatch } from "../page-find";
import { textFormat } from "../log-format";
import { CodeBlock } from "./LogBlock";
import { LoadingIndicator } from "./EmptyState";

interface Props {
  questId: string;
  stepId: string;
  reference: string;
}

const WINDOW = 12000;

function characterBoundary(text: string, offset: number): number {
  const code = text.charCodeAt(offset);
  return code >= 0xdc00 && code <= 0xdfff ? offset - 1 : offset;
}

export const StepOutput = memo(function StepOutput({ questId, stepId, reference }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [activated, setActivated] = useState(false);
  const [requested, setWindow] = useState({ start: 0, end: WINDOW });
  const root = useRef<HTMLDivElement>(null);
  const output = useQuery({
    queryKey: ["step-output", questId, stepId, reference],
    queryFn: async () => {
      const result = await api.stepOutput(questId, stepId);
      if (result.reference !== reference) throw new Error("Output changed. Refresh the quest to read its latest output.");
      return result.text;
    },
    enabled: activated,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const block = useMemo(() => output.data === undefined ? undefined : textFormat(output.data), [output.data]);
  const text = block?.text ?? "";
  const window = { start: characterBoundary(text, requested.start), end: characterBoundary(text, requested.end) };
  const documents = useMemo(() => block === undefined ? [] : [{ key: "output", text: block.text, offset: window.start }], [block, window.start]);
  const reveal = (_key: string, match: TextMatch) => {
    setExpanded(true);
    const start = Math.max(0, match.start - 1000);
    setWindow({ start, end: Math.max(start + WINDOW, match.end) });
  };
  const indexed = useFindDocuments(root, documents, reveal);
  return (
    <div ref={root} className="my-2">
      <button type="button" className={ghostButton} aria-expanded={expanded} onClick={() => { setActivated(true); setExpanded(!expanded); }}>
        {expanded ? "Collapse output" : "Show full output"}
      </button>
      {expanded && output.isPending && <LoadingIndicator label="Loading full output…" />}
      {expanded && output.isError && <div role="alert">{output.error.message}<button type="button" className={ghostButton} onClick={() => { void output.refetch(); }}>Retry output</button></div>}
      {expanded && block !== undefined && (
        <>
          <div data-page-find-indexed={indexed ? "" : undefined}>
            <CodeBlock block={{ ...block, text: text.slice(window.start, window.end) }} document="output" full />
          </div>
          {text.length > WINDOW && <nav aria-label="Full output windows">
            <button type="button" className={ghostButton} disabled={window.start === 0} onClick={() => setWindow({ start: Math.max(0, window.start - WINDOW), end: Math.max(WINDOW, window.start) })}>Previous output</button>
            <button type="button" className={ghostButton} disabled={window.end >= text.length} onClick={() => setWindow({ start: window.end, end: window.end + WINDOW })}>Next output</button>
          </nav>}
        </>
      )}
    </div>
  );
});
