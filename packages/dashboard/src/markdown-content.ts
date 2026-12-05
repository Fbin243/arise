import type { ElementContent, Root } from "hast";
import { defaultUrlTransform, type UrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { linkTokens } from "./link-tokens";

const excluded = new Set(["a", "code", "pre", "script", "style"]);
const blocks = new Set(["p", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "li", "div", "table", "hr", "blockquote", "ul", "ol"]);

type Container = Root | Extract<ElementContent, { type: "element" }>;

function linkChildren(parent: Container): void {
  const children: ElementContent[] = [];
  for (const child of parent.children) {
    if (child.type === "text") {
      for (const { text, target } of linkTokens(child.value)) {
        const label = { type: "text" as const, value: text };
        children.push(target ? { type: "element", tagName: "a", properties: { href: target }, children: [label] } : label);
      }
    } else if (child.type === "element") {
      if (!excluded.has(child.tagName)) linkChildren(child);
      children.push(child);
    }
  }
  parent.children = children;
}

export function markdownLinks() {
  return linkChildren;
}

export const markdownUrl: UrlTransform = (value, key, node) => {
  if (key === "href" && node.tagName === "a" && !/^(?:javascript|vbscript|data|blob):/i.test(value.replace(/[\s\p{Cc}]/gu, ""))) return value;
  return defaultUrlTransform(value) || undefined;
};

type InlinePiece = { image: boolean; nodes: ElementContent[] };

function splitImageLinks(children: ElementContent[], href: string): InlinePiece[] {
  const pieces: InlinePiece[] = [];
  for (const child of children) {
    for (const piece of imageLinkPieces(child, href)) {
      const previous = pieces.at(-1);
      if (!piece.image && previous && !previous.image) {
        for (const node of piece.nodes) previous.nodes.push(node);
      } else {
        pieces.push(piece);
      }
    }
  }
  return pieces;
}

function imageLinkPieces(node: ElementContent, href: string): InlinePiece[] {
  if (node.type !== "element") return [{ image: false, nodes: [node] }];
  if (node.tagName === "img") {
    node.properties["data-image-link"] = href;
    return [{ image: true, nodes: [node] }];
  }
  const pieces = splitImageLinks(node.children, href);
  if (!pieces.some((piece) => piece.image)) return [{ image: false, nodes: [node] }];
  return pieces.map(({ image, nodes }) => ({ image, nodes: [{ ...node, children: nodes }] }));
}

function separateImageLinks(parent: Container): void {
  parent.children = parent.children.flatMap((node): ElementContent[] => {
    if (node.type === "doctype") return [];
    if (node.type !== "element") return [node];
    const href = node.properties["href"];
    if (node.tagName !== "a" || typeof href !== "string") {
      separateImageLinks(node);
      return [node];
    }
    const pieces = splitImageLinks(node.children, markdownUrl(href, "href", node) ?? "");
    if (!pieces.some((piece) => piece.image)) return [node];
    return pieces.flatMap(({ image, nodes }) => image ? nodes : [{ ...node, children: nodes }]);
  });
}

export function markdownImageLinks() {
  return separateImageLinks;
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkRehype);

type MarkdownNode = ReturnType<typeof parser.parse> | ReturnType<typeof parser.parse>["children"][number];

function spanningCodeStart(node: MarkdownNode, cutoff: number): number | undefined {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start !== undefined && start >= cutoff) return undefined;
  if (end !== undefined && end <= cutoff) return undefined;
  if (node.type === "inlineCode") return start;
  if (!("children" in node)) return undefined;
  for (const child of node.children) {
    const found = spanningCodeStart(child, cutoff);
    if (found !== undefined) return found;
  }
  return undefined;
}

function uncertainCodeStart(context: string, cutoff: number): number {
  const delimiters = new Set<string>();
  for (const match of context.slice(0, cutoff).matchAll(/\\?`+/g)) {
    const run = match[0];
    delimiters.add(run.startsWith("\\") ? run.slice(1) : run);
    if (run.startsWith("\\") && run.length > 2) delimiters.add(run.slice(2));
  }
  let earliest = cutoff;
  for (const delimiter of delimiters) {
    const start = spanningCodeStart(parser.parse(`${context} ${delimiter}`), cutoff);
    if (start !== undefined) earliest = Math.min(earliest, start);
  }
  return earliest;
}

export function markdownPreview(text: string, cutoff: number): string {
  const prefix = text.slice(0, cutoff);
  if (!prefix.includes("`")) return prefix;
  const contextEnd = cutoff + 1024;
  const context = text.slice(0, contextEnd);
  const crossing = spanningCodeStart(parser.parse(context), cutoff) ?? cutoff;
  const start = text.length > contextEnd ? Math.min(crossing, uncertainCodeStart(context, cutoff)) : crossing;
  if (start === cutoff) return prefix;
  const opener = /^`+/.exec(prefix.slice(start))?.[0];
  if (!opener || start + opener.length >= cutoff) return prefix.slice(0, start);
  return `${prefix} ${opener}`;
}

function collect(parent: Container, pieces: string[]): void {
  for (const child of parent.children) {
    if (child.type === "text") pieces.push(child.value);
    if (child.type !== "element") continue;
    const block = blocks.has(child.tagName);
    if (block) pieces.push("\0");
    collect(child, pieces);
    if (block) pieces.push("\0");
  }
}

export function markdownSearchText(text: string): string {
  const pieces: string[] = [];
  collect(parser.runSync(parser.parse(text)), pieces);
  return pieces.join("");
}
