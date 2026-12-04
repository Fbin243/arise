import { createContext, useContext, useMemo, type ReactNode } from "react";
import { linkTokens } from "../link-tokens";
import { type RepositoryContext, resolveReference } from "../repository-links";
import { ExternalLink, linkStyle } from "./ExternalLink";

export const RepositoryLinks = createContext<RepositoryContext | undefined>(undefined);

export function ContentLink({ href = "", children }: { href?: string | undefined; children?: ReactNode }) {
  const context = useContext(RepositoryLinks);
  return <ExternalLink {...resolveReference(href, context)} className={linkStyle}>{children}</ExternalLink>;
}

export function LinkedText({ text }: { text: string }) {
  const tokens = useMemo(() => linkTokens(text), [text]);
  let index = 0;
  return tokens.map(({ text: label, target }) => {
    const key = index;
    index += label.length;
    return target ? <ContentLink key={key} href={target}>{label}</ContentLink> : label;
  });
}
