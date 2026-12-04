import { createContext, useContext, useMemo, type ReactNode } from "react";
import { linkTokens } from "../link-tokens";
import { type RepositoryContext, resolveReference } from "../repository-links";
import { ExternalLink, linkStyle } from "./ExternalLink";

export const RepositoryLinks = createContext<RepositoryContext | undefined>(undefined);

export function ContentLink({ href = "", children }: { href?: string | undefined; children?: ReactNode }) {
  const context = useContext(RepositoryLinks);
  return <ExternalLink {...resolveReference(href, context)} className={linkStyle}>{children}</ExternalLink>;
}

export function LinkedText({ text, start = 0, end = text.length }: { text: string; start?: number; end?: number }) {
  const tokens = useMemo(() => linkTokens(text), [text]);
  let index = 0;
  return tokens.map(({ text: label, target }) => {
    const key = index;
    index += label.length;
    if (index <= start || key >= end) return null;
    if (key < start || index > end) return label.slice(Math.max(0, start - key), end - key);
    return target ? <ContentLink key={key} href={target}>{label}</ContentLink> : label;
  });
}
