export interface TextMatch {
  start: number;
  end: number;
}

interface FoldedText {
  text: string;
  starts: number[];
  ends: number[];
}

function fold(value: string): FoldedText {
  const result: FoldedText = { text: "", starts: [], ends: [] };
  let offset = 0;
  for (const match of value.matchAll(/\s+|[^\x00-\x7f]/gu)) {
    appendAscii(value.slice(offset, match.index), offset, result);
    const point = match[0];
    const normalized = searchText(point);
    const repeatedSpace = normalized === " " && result.text.endsWith(" ");
    if (normalized === "" || repeatedSpace) {
      if (result.ends.length > 0) result.ends[result.ends.length - 1] = match.index + point.length;
    } else {
      result.text += normalized;
      for (let i = 0; i < normalized.length; i++) {
        result.starts.push(match.index);
        result.ends.push(match.index + point.length);
      }
    }
    offset = match.index + point.length;
  }
  appendAscii(value.slice(offset), offset, result);
  return result;
}

function appendAscii(value: string, offset: number, result: FoldedText): void {
  result.text += value.toLowerCase();
  for (let index = 0; index < value.length; index++) {
    result.starts.push(offset + index);
    result.ends.push(offset + index + 1);
  }
}

export function searchText(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/đ/g, "d").replace(/\s+/g, " ");
}

export function findText(value: string, query: string): TextMatch[] {
  const needle = searchText(query).trim();
  if (needle === "") return [];
  if (/^[\x00-\x7f]*$/.test(value)) {
    const pattern = needle.split(" ").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    return [...value.matchAll(new RegExp(pattern, "gi"))].map((match) => ({ start: match.index, end: match.index + match[0].length }));
  }
  const normalized = searchText(value);
  if (!normalized.includes(needle)) return [];
  if (normalized === value) {
    const matches: TextMatch[] = [];
    let index = value.indexOf(needle);
    while (index >= 0) {
      matches.push({ start: index, end: index + needle.length });
      index = value.indexOf(needle, index + needle.length);
    }
    return matches;
  }
  const source = fold(value);
  const matches: TextMatch[] = [];
  let index = source.text.indexOf(needle);
  while (index >= 0) {
    const start = source.starts[index];
    const end = source.ends[index + needle.length - 1];
    if (start !== undefined && end !== undefined) matches.push({ start, end });
    index = source.text.indexOf(needle, index + needle.length);
  }
  return matches;
}

export interface PageMatch extends TextMatch {
  element: HTMLElement;
  range: Range | null;
  control: HTMLInputElement | HTMLTextAreaElement | null;
  order?: number;
  identity?: string;
  reveal?: () => void;
  target?: HTMLElement | undefined;
}

interface Segment {
  node: Text;
  start: number;
  end: number;
}

const NON_SEARCHABLE = "script,style,svg,textarea,input,select,.sr-only,[hidden],[inert],[data-page-find],[data-page-find-ignore]";
const EXCLUDED = `${NON_SEARCHABLE},[aria-hidden=true]`;
const INDEXED_EXCLUDED = `${NON_SEARCHABLE},[aria-hidden=true]:not([data-page-find-preview])`;
const BLOCKS = "p,pre,h1,h2,h3,h4,h5,h6,summary,td,th,li,dt,dd,label,button:not([data-inline-link]),div,section,article,main";

function excluded(element: HTMLElement, root: HTMLElement, cache: Map<HTMLElement, boolean>, selector = EXCLUDED): boolean {
  const known = cache.get(element);
  if (known !== undefined) return known;
  const style = getComputedStyle(element);
  const parent = element.parentElement;
  const result = element.matches(selector) || style.display === "none" || style.visibility === "hidden"
    || (element !== root && parent !== null && excluded(parent, root, cache, selector));
  cache.set(element, result);
  return result;
}

function textGroups(root: HTMLElement, indexed: boolean): Map<HTMLElement, Segment[]> {
  const groups = new Map<HTMLElement, Segment[]>();
  const cache = new Map<HTMLElement, boolean>();
  const selector = indexed ? INDEXED_EXCLUDED : EXCLUDED;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const element = node.parentElement;
    const owner = element?.closest("[data-page-find-indexed],[data-page-find-native]");
    if (node instanceof Text && element && (indexed || !owner?.hasAttribute("data-page-find-indexed")) && !excluded(element, root, cache, selector)) {
      const block = element.closest<HTMLElement>(BLOCKS) ?? root;
      const segments = groups.get(block) ?? [];
      const start = segments.at(-1)?.end ?? 0;
      segments.push({ node, start, end: start + node.length });
      groups.set(block, segments);
    }
    node = walker.nextNode();
  }
  return groups;
}

function textMatches(element: HTMLElement, segments: Segment[], query: string): PageMatch[] {
  const text = segments.map((segment) => segment.node.data).join("");
  return findText(text, query).flatMap((match) => {
    const first = segments.find((segment) => segment.end > match.start);
    const last = segments.find((segment) => segment.end >= match.end);
    if (!first || !last) return [];
    const range = document.createRange();
    range.setStart(first.node, match.start - first.start);
    range.setEnd(last.node, match.end - last.start);
    return [{ ...match, element, range, control: null }];
  });
}

function controlMatches(root: HTMLElement, query: string): PageMatch[] {
  const cache = new Map<HTMLElement, boolean>();
  const controls = root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea");
  return [...controls].flatMap((control) => {
    if (control instanceof HTMLInputElement && !["text", "search", "url", "tel", "email"].includes(control.type)) return [];
    const parent = control.parentElement;
    if (!parent || control.closest("[data-page-find],[data-page-find-ignore],[hidden],[inert],[aria-hidden=true]")) return [];
    const style = getComputedStyle(control);
    if (excluded(parent, root, cache) || style.display === "none" || style.visibility === "hidden") return [];
    return findText(control.value, query).map((match) => ({ ...match, element: control, range: null, control }));
  });
}

export function findInPage(root: HTMLElement, query: string, indexed = false): PageMatch[] {
  if (query.trim() === "") return [];
  const matches = [...textGroups(root, indexed)].flatMap(([element, segments]) => textMatches(element, segments, query));
  matches.push(...controlMatches(root, query));
  return matches.sort((a, b) => {
    if (a.element === b.element) return a.start - b.start;
    return a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });
}

export function samePageMatches(previous: PageMatch[], next: PageMatch[]): boolean {
  return previous.length === next.length && previous.every((match, index) => {
    const other = next[index];
    return match.element === other?.element && match.start === other.start && match.end === other.end
      && match.identity === other.identity
      && match.range?.startContainer === other.range?.startContainer && match.range?.endContainer === other.range?.endContainer
      && match.range?.startOffset === other.range?.startOffset && match.range?.endOffset === other.range?.endOffset;
  });
}
