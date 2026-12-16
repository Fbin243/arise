import { useState } from "react";
import { blockKey, type LogBlock as LogBlockValue } from "../log-format";
import { useFindReveal } from "../page-find-state";
import { transcriptIoLabel } from "../ui";
import { useLinePreview, useLinePreviewTail } from "./line-preview";
import { LinkedText } from "./LinkedText";
import { SyntaxCode } from "./syntax-highlight";

function diffTone(line: string): string {
  if (line.startsWith("+") && !line.startsWith("+++")) return "bg-ok/10";
  if (line.startsWith("-") && !line.startsWith("---")) return "bg-bad/10";
  if (line.startsWith("@@")) return "bg-accent/8 text-dim";
  return "";
}

function DiffLines({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <>
      {lines.map((line, index) => (
        <span key={String(index)} className={`block ${diffTone(line)}`}>
          {index < lines.length - 1 ? `${line}\n` : line}
        </span>
      ))}
    </>
  );
}

function Segment({ text, block }: { text: string; block: LogBlockValue }) {
  if (block.kind === "diff") return <DiffLines text={text} />;
  return block.kind === "text" ? <LinkedText text={text} /> : <SyntaxCode text={text} language={block.language} />;
}

function BlockText({ block }: { block: LogBlockValue }) {
  const [expanded, setExpanded] = useState(false);
  const preview = useLinePreview(block.text);
  const collapsed = !expanded && preview !== undefined;
  const tailStart = useLinePreviewTail(block.text, collapsed);
  useFindReveal(block.text, () => setExpanded(true), collapsed);
  if (!collapsed) return <Segment text={block.text} block={block} />;
  return (
    <>
      <Segment text={block.text.slice(0, preview.headEnd)} block={block} />
       <button type="button" className="icon-action mx-1" aria-label="Show full value" title="Show full value" onClick={(event) => { event.preventDefault(); setExpanded(true); }}>...</button>
      <Segment text={block.text.slice(tailStart)} block={block} />
    </>
  );
}

const blockStyle: Record<LogBlockValue["kind"], string> = {
  json: "whitespace-pre-wrap wrap-anywhere",
  code: "whitespace-pre overflow-x-auto",
  diff: "whitespace-pre overflow-x-auto",
  shell: "whitespace-pre-wrap wrap-anywhere",
  text: "whitespace-pre-wrap wrap-anywhere",
};

export const codeFrame = "my-1 border border-line bg-panel px-2 py-1.5 text-xs";

interface CodeBlockProps {
  block: LogBlockValue;
  document?: string;
  className?: string;
  full?: boolean;
}

export function CodeBlock({ block, document, className = codeFrame, full = false }: CodeBlockProps) {
  return (
    <pre data-find-document={document} data-log-format={block.kind} className={`log-block font-mono leading-relaxed text-code ${className} ${blockStyle[block.kind]}`}>
      <code className={block.kind === "text" ? undefined : `language-${block.language}`}>
        {full ? <Segment text={block.text} block={block} /> : <BlockText block={block} />}
      </code>
    </pre>
  );
}

export function LogBlocks({ blocks, label, document }: { blocks: readonly LogBlockValue[]; label: string; document: string }) {
  return (
    <>
      {blocks.map((block, index) => (
        <div key={`${block.label}:${String(index)}`}>
          <div className={transcriptIoLabel}>{[label, block.label].filter((part) => part !== "").join(" · ")}<span className="ml-2 font-normal normal-case text-dim">{block.kind === "text" ? "" : block.language}</span></div>
          <CodeBlock block={block} document={blockKey(document, blocks, index)} />
        </div>
      ))}
    </>
  );
}
