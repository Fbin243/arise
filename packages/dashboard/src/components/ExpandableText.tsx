import { useState } from "react";
import { useFindReveal } from "../page-find-state";

export function ExpandableText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  useFindReveal(text, () => setExpanded(true), !expanded && text.length > 600);
  if (expanded || text.length <= 600) return <>{text}</>;
  return (
    <>
      {text.slice(0, 300)}
      <button type="button" className="mx-1 cursor-pointer text-accent underline" aria-label="Show full value" onClick={(event) => { event.preventDefault(); setExpanded(true); }}>...</button>
      {text.slice(-300)}
    </>
  );
}
