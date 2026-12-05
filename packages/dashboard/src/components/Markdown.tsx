import type { Components } from "react-markdown";
import { memo, useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { markdownImageLinks, markdownLinks, markdownPreview, markdownUrl } from "../markdown-content";
import { ContentLink } from "./LinkedText";
import { QuestImage } from "./QuestImage";
import { useLinePreview } from "./line-preview";
import { SyntaxCode } from "./syntax-highlight";

const heading = "mt-4 mb-2 font-display font-semibold tracking-wide text-fg first:mt-0";

const components: Components = {
  h1: ({ children }) => <h3 className={`${heading} text-lg`}>{children}</h3>,
  h2: ({ children }) => <h4 className={`${heading} text-base`}>{children}</h4>,
  h3: ({ children }) => <h5 className={`${heading} text-md`}>{children}</h5>,
  h4: ({ children }) => <h6 className={`${heading} text-sm`}>{children}</h6>,
  h5: ({ children }) => <h6 className={`${heading} text-sm`}>{children}</h6>,
  h6: ({ children }) => <h6 className={`${heading} text-sm`}>{children}</h6>,
  p: ({ children }) => <p className="my-2 leading-relaxed first:mt-0 last:mb-0">{children}</p>,
  a: ContentLink,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed marker:text-dim">{children}</li>,
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-edge pl-3 text-muted">{children}</blockquote>,
  hr: () => <hr className="my-4 border-line" />,
  pre: ({ children }) => (
    <pre className="log-block my-2 overflow-x-auto border border-line bg-panel px-3 py-2 font-mono text-xs leading-relaxed text-code">{children}</pre>
  ),
  code: ({ className, children }) => (
    <code className={`${className ?? ""} bg-panel-2 px-1 py-px font-mono text-[0.92em] text-code [pre_&]:bg-transparent [pre_&]:p-0`}>
      {typeof children === "string" && className?.startsWith("language-") ? <SyntaxCode text={children} language={className.slice(9)} /> : children}
    </code>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border border-line bg-panel px-2 py-1 font-semibold text-fg">{children}</th>,
  td: ({ children }) => <td className="border border-line px-2 py-1 align-top">{children}</td>,
  img: ({ src, alt }) => <img src={typeof src === "string" && src ? src : undefined} alt={alt ?? ""} className="my-2 max-w-full" />,
};

export const Markdown = memo(function Markdown({ text, clippedWord = false, imageQuestId }: { text: string; clippedWord?: boolean; imageQuestId?: string }) {
  const renderers = useMemo<Components>(() => {
    if (imageQuestId === undefined) return components;
    return {
      ...components,
      img: ({ src, alt, node }) => {
        const source = typeof src === "string" ? src : "";
        const href = node?.properties["data-image-link"];
        return <QuestImage key={source} source={source} alt={alt ?? ""} questId={imageQuestId} link={typeof href === "string" ? href : undefined} />;
      },
    };
  }, [imageQuestId]);
  return (
    <div className="text-sm wrap-anywhere text-fg">
      <ReactMarkdown skipHtml unwrapDisallowed disallowedElements={clippedWord ? ["a", "img"] : undefined} remarkPlugins={[remarkGfm]} rehypePlugins={imageQuestId === undefined ? [markdownLinks] : [markdownLinks, markdownImageLinks]} urlTransform={markdownUrl} components={renderers}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

export function ExpandableMarkdown({ text, selected }: { text: string; selected: number }) {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { if (selected > 0) setExpanded(true); }, [selected]);
  const lines = useLinePreview(text);
  const collapsed = !expanded && selected <= 0;
  const preview = useMemo(() => {
    if (!collapsed || !lines) return;
    const limit = 300;
    if (lines.headLimit <= limit) return { text: markdownPreview(text, lines.headLimit), clippedWord: false };
    const prefix = text.slice(0, limit + 1);
    const paragraphEnd = prefix.lastIndexOf("\n\n");
    const wordEnd = prefix.search(/\s\S*$/u);
    const end = paragraphEnd > 0 ? paragraphEnd : wordEnd;
    return { text: markdownPreview(text, end > 0 ? end : limit), clippedWord: end <= 0 };
  }, [collapsed, lines, text]);
  if (!preview) return <Markdown text={text} />;
  return <>
    <Markdown text={preview.text} clippedWord={preview.clippedWord} />
    <button type="button" className="icon-action size-6 min-h-6 min-w-6 p-0 text-accent" aria-label="Show full message" title="Show full message" onClick={() => setExpanded(true)}>...</button>
  </>;
}
