import type { HighlighterCore, ThemedTokenWithVariants } from "shiki/core";

export type CodeToken = ThemedTokenWithVariants;

let engine: Promise<HighlighterCore> | undefined;
const languages = new Map<string, Promise<boolean>>();
const cache = new Map<string, CodeToken[][]>();
const CACHE_LIMIT = 500_000;
let cachedSize = 0;

function tokensOf(instance: HighlighterCore, text: string, language: string): CodeToken[][] {
  const key = `${language}\0${text}`;
  const existing = cache.get(key);
  if (existing) {
    cache.delete(key);
    cache.set(key, existing);
    return existing;
  }
  const tokens = instance.codeToTokensWithThemes(text, { lang: language, themes: { light: "github-light-default", dark: "github-dark-default" } });
  if (key.length > CACHE_LIMIT) return tokens;
  cache.set(key, tokens);
  cachedSize += key.length;
  while (cachedSize > CACHE_LIMIT || cache.size > 64) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
    cachedSize -= oldest.length;
  }
  return tokens;
}

function highlighter(): Promise<HighlighterCore> {
  engine ??= Promise.all([import("shiki/core"), import("shiki/engine/javascript"), import("shiki/themes/github-light-default.mjs"), import("shiki/themes/github-dark-default.mjs")]).then(([core, regex, light, dark]) =>
    core.createHighlighterCore({
      langs: [],
      themes: [light.default, dark.default],
      engine: regex.createJavaScriptRegexEngine(),
    }),
  );
  return engine;
}

function loadLanguage(language: string): Promise<boolean> {
  const cached = languages.get(language);
  if (cached) return cached;
  const loading = Promise.all([highlighter(), import("shiki/langs")]).then(async ([instance, catalog]) => {
    const loader = Object.entries(catalog.bundledLanguages).find(([name]) => name === language)?.[1];
    if (!loader) return false;
    await instance.loadLanguage(loader);
    return true;
  });
  languages.set(language, loading);
  return loading;
}

export async function tokenize(texts: readonly string[], language: string): Promise<CodeToken[][][]> {
  if (!(await loadLanguage(language))) return [];
  const instance = await highlighter();
  return texts.map((text) => tokensOf(instance, text, language));
}
