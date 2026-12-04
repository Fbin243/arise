import { type CSSProperties, Fragment, memo, useEffect, useMemo, useState } from "react";
import type { CodeToken } from "./shiki-engine";

export const HIGHLIGHT_LINES = 5000;
export const HIGHLIGHT_LIMIT = 100_000;

function withinLimits(texts: readonly string[]): boolean {
  if (texts.reduce((sum, text) => sum + text.length, 0) > HIGHLIGHT_LIMIT) return false;
  return texts.every((text) => {
    const lines = text.split(/\r\n|\r|\n/);
    return lines.length <= HIGHLIGHT_LINES && lines.every((line) => line.length <= 2000);
  });
}

export function useCodeTokens(texts: readonly string[], language: string, delay = 0): CodeToken[][][] {
  const [result, setResult] = useState<{ texts: readonly string[]; language: string; tokens: CodeToken[][][] } | null>(null);
  useEffect(() => {
    if (language === "plaintext" || !withinLimits(texts)) return;
    let current = true;
    const timer = setTimeout(() => {
      import("./shiki-engine")
      .then((engine) => current ? engine.tokenize(texts, language) : [])
      .then(
        (tokens) => {
          if (current) setResult({ texts, language, tokens });
        },
        () => {
          if (current) setResult({ texts, language, tokens: [] });
        },
      );
    }, delay);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [texts, language, delay]);
  return result?.texts === texts && result.language === language ? result.tokens : [];
}

interface TokenStyle extends CSSProperties {
  "--syntax-light": string | undefined;
  "--syntax-dark": string | undefined;
}

function tokenStyle(token: CodeToken): TokenStyle {
  return { "--syntax-light": token.variants["light"]?.color, "--syntax-dark": token.variants["dark"]?.color };
}

export const CodeText = memo(function CodeText({ text, tokens }: { text: string; tokens?: CodeToken[] | undefined }) {
  if (!tokens) return <>{text}</>;
  return <>{tokens.map((token) => <span className="syntax-token" key={token.offset} style={tokenStyle(token)}>{token.content}</span>)}</>;
});

export function SyntaxCode({ text, language }: { text: string; language: string }) {
  const texts = useMemo(() => [text], [text]);
  const tokens = useCodeTokens(texts, language, 150)[0];
  const lines = useMemo(() => text.split(/\r\n|\r|\n/), [text]);
  const breaks = useMemo(() => text.match(/\r\n|\r|\n/g) ?? [], [text]);
  if (!tokens) return <>{text}</>;
  return <>{lines.map((line, index) => <Fragment key={String(index)}><CodeText text={line} tokens={tokens[index]} />{breaks[index] ?? ""}</Fragment>)}</>;
}
