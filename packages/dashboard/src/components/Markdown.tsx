import { createCodePlugin } from "@streamdown/code";
import { memo, type ReactNode, useEffect, useMemo, useState } from "react";
import { type Components, type ExtraProps, Streamdown } from "streamdown";
import { approvalPreviewUrl, markdownLinks, markdownPreview, markdownUrl } from "../markdown-content";
import { ContentLink } from "./LinkedText";
import { useLinePreview } from "./line-preview";

const plugins = { code: createCodePlugin({ themes: ["github-light-default", "github-dark-default"] }) };
const components: Components = {
  a: ({ href, children }: ExtraProps & { href?: string; children?: ReactNode }) => <ContentLink href={href}>{children}</ContentLink>,
  strong: ({ children }: ExtraProps & { children?: ReactNode }) => <strong className="font-semibold">{children}</strong>,
};
const layout = "markdown-arise space-y-2 text-sm wrap-break-word";

export const Markdown = memo(function Markdown({ text, clippedWord = false, approvalPreview = false }: { text: string; clippedWord?: boolean; approvalPreview?: boolean }) {
  return (
    <Streamdown mode="static" className={layout} skipHtml unwrapDisallowed disallowedElements={clippedWord ? ["a", "img"] : undefined} rehypePlugins={[markdownLinks]} urlTransform={approvalPreview ? approvalPreviewUrl : markdownUrl} components={components} plugins={plugins} lineNumbers={false}>
      {text}
    </Streamdown>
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
