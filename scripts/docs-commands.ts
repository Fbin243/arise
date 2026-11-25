export interface CommandTree {
  [name: string]: CommandTree;
}

export interface Invocation {
  file: string;
  line: number;
  words: string[];
}

export interface Problem {
  file: string;
  line: number;
  command: string;
  message: string;
}

const inlineCode = /`([^`\n]+)`/g;
const separators = /\s(?:\|\||\||&&|;|#|>|<<)\s.*$|\s#.*$/;
const noise = /^[-<[("'$/.~{]/;

function wordsOf(text: string): string[] {
  const trimmed = text
    .trim()
    .replace(/^\$\s+/, "")
    .replace(separators, "");
  return trimmed.startsWith("arise ") ? trimmed.split(/\s+/).slice(1) : [];
}

export function extractInvocations(file: string, markdown: string): Invocation[] {
  const found: Invocation[] = [];
  let fenced = false;
  markdown.split("\n").forEach((text, index) => {
    if (/^\s*```/.test(text)) {
      fenced = !fenced;
      return;
    }
    const line = index + 1;
    const candidates = fenced ? [text] : [...text.matchAll(inlineCode)].map((m) => m[1] ?? "");
    for (const candidate of candidates) {
      const words = wordsOf(candidate);
      if (words.length > 0) found.push({ file, line, words });
    }
  });
  return found;
}

export function checkInvocation(tree: CommandTree, invocation: Invocation): Problem | undefined {
  let node = tree;
  const path: string[] = [];
  for (const word of invocation.words) {
    const children = Object.keys(node);
    if (children.length === 0 || noise.test(word)) return undefined;
    const next = node[word];
    if (next === undefined) {
      const command = ["arise", ...path, word].join(" ");
      const known = children.join(", ");
      return {
        file: invocation.file,
        line: invocation.line,
        command,
        message: `unknown ${path.length === 0 ? "command" : "subcommand"} "${word}"; expected one of: ${known}`,
      };
    }
    node = next;
    path.push(word);
  }
  return undefined;
}

export function checkDocument(tree: CommandTree, file: string, markdown: string): Problem[] {
  return extractInvocations(file, markdown).flatMap((invocation) => {
    const problem = checkInvocation(tree, invocation);
    return problem === undefined ? [] : [problem];
  });
}
