import { useState } from "react";
import { useFindReveal } from "../page-find-state";
import { LinkedText } from "./LinkedText";

export function ExpandableText({ text, links = false }: { text: string; links?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  useFindReveal(text, () => setExpanded(true), !expanded && text.length > 600);
  if (expanded || text.length <= 600) return links ? <LinkedText text={text} /> : <>{text}</>;
  return (
    <>
      {links ? <LinkedText text={text} end={300} /> : text.slice(0, 300)}
      <button type="button" className="mx-1 cursor-pointer text-accent underline" aria-label="Show full value" onClick={(event) => { event.preventDefault(); setExpanded(true); }}>...</button>
      {links ? <LinkedText text={text} start={text.length - 300} /> : text.slice(-300)}
    </>
  );
}
