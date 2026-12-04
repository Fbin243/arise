import { useState } from "react";
import { useFindReveal } from "../page-find-state";
import { useLinePreview, useLinePreviewTail } from "./line-preview";
import { LinkedText } from "./LinkedText";

export function ExpandableText({ text, links = false }: { text: string; links?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const preview = useLinePreview(text);
  const collapsed = !expanded && preview !== undefined;
  const tailStart = useLinePreviewTail(text, collapsed);
  useFindReveal(text, () => setExpanded(true), collapsed);
  if (!collapsed) return links ? <LinkedText text={text} /> : <>{text}</>;
  const head = text.slice(0, preview.headEnd);
  const tail = text.slice(tailStart);
  return (
    <>
      {links ? <LinkedText text={head} /> : head}
      <button type="button" className="icon-action mx-1 size-6 min-h-6 min-w-6 p-0 text-accent" aria-label="Show full value" title="Show full value" onClick={(event) => { event.preventDefault(); setExpanded(true); }}>...</button>
      {links ? <LinkedText text={tail} /> : tail}
    </>
  );
}
