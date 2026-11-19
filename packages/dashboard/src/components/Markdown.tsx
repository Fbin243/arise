import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const heading = "mt-4 mb-2 font-display font-semibold tracking-wide text-fg first:mt-0";

const components: Components = {
  h1: ({ children }) => <h3 className={`${heading} text-lg`}>{children}</h3>,
  h2: ({ children }) => <h4 className={`${heading} text-base`}>{children}</h4>,
  h3: ({ children }) => <h5 className={`${heading} text-md`}>{children}</h5>,
  h4: ({ children }) => <h6 className={`${heading} text-sm`}>{children}</h6>,
  h5: ({ children }) => <h6 className={`${heading} text-sm`}>{children}</h6>,
  h6: ({ children }) => <h6 className={`${heading} text-sm`}>{children}</h6>,
  p: ({ children }) => <p className="my-2 leading-relaxed first:mt-0 last:mb-0">{children}</p>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener" className="text-accent underline underline-offset-2 hover:text-accent-hi">
      {children}
    </a>
  ),
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed marker:text-dim">{children}</li>,
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-edge pl-3 text-muted">{children}</blockquote>,
  hr: () => <hr className="my-4 border-line" />,
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto border border-line bg-panel px-3 py-2 font-mono text-xs leading-relaxed text-code">{children}</pre>
  ),
  code: ({ className, children }) => (
    <code className={`${className ?? ""} bg-panel-2 px-1 py-px font-mono text-[0.92em] text-code [pre_&]:bg-transparent [pre_&]:p-0`}>
      {children}
    </code>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border border-line bg-panel px-2 py-1 font-semibold text-fg">{children}</th>,
  td: ({ children }) => <td className="border border-line px-2 py-1 align-top">{children}</td>,
  img: ({ src, alt }) => <img src={typeof src === "string" ? src : undefined} alt={alt ?? ""} className="my-2 max-w-full" />,
};

export function Markdown({ text }: { text: string }) {
  return (
    <div className="text-sm wrap-anywhere text-fg">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
