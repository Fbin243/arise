import { parse } from "@babel/parser";
import { type JSXElement, type JSXOpeningElement, type Node, traverseFast } from "@babel/types";

type Bindings = ReadonlyMap<string, Node | null>;
type Content = "empty" | "glyph" | "text";

const presets = new Set(["button", "ghostButton", "dangerButton", "primaryButton", "field", "tab", "option", "surface", "sysWindow"]);
const glyphs = new Set(["Icon", "svg"]);
const transparent = new Set(["span", "div", "i", "b", "small", "strong", "em", "Spin"]);

function attribute(tag: JSXOpeningElement, name: string): Node | null | undefined {
  const prop = tag.attributes.find((item) => item.type === "JSXAttribute" && item.name.type === "JSXIdentifier" && item.name.name === name);
  if (prop?.type !== "JSXAttribute") return undefined;
  return prop.value?.type === "JSXExpressionContainer" ? prop.value.expression : prop.value;
}

function mayBeCompact(tag: JSXOpeningElement): boolean {
  const show = attribute(tag, "showLabel");
  return show !== null && !(show?.type === "BooleanLiteral" && show.value);
}

function tagName(tag: JSXOpeningElement): string {
  return tag.name.type === "JSXIdentifier" ? tag.name.name : "";
}

function combine(left: Content, right: Content): Content {
  if (left === "text" || right === "text") return "text";
  if (left === "glyph" || right === "glyph") return "glyph";
  return "empty";
}

function childrenOf(children: readonly Node[], bindings: Bindings): Content[] {
  return children.reduce<Content[]>((states, child) =>
    [...new Set(states.flatMap((state) => contentOf(child, bindings).map((content) => combine(state, content))))], ["empty"]);
}

function elementContent({ openingElement: tag, children }: JSXElement, bindings: Bindings): Content[] {
  const name = tagName(tag);
  const classes = classTokens(attribute(tag, "className"), bindings, "always");
  const hidden = attribute(tag, "hidden");
  if (classes.includes("sr-only") || classes.includes("hidden") || hidden === null || (hidden?.type === "BooleanLiteral" && hidden.value)) return ["empty"];
  if (name === "ActionLabel" || name === "ActionButton") {
    if (!mayBeCompact(tag)) return ["text"];
    return attribute(tag, "showLabel") === undefined ? ["glyph"] : ["glyph", "text"];
  }
  if (glyphs.has(name)) return ["glyph"];
  if (transparent.has(name)) return childrenOf(children, bindings);
  return ["text"];
}

function contentOf(node: Node | null | undefined, bindings: Bindings): Content[] {
  switch (node?.type) {
    case "JSXElement": return elementContent(node, bindings);
    case "JSXFragment": return childrenOf(node.children, bindings);
    case "JSXExpressionContainer": return contentOf(node.expression, bindings);
    case "ConditionalExpression": return [...contentOf(node.consequent, bindings), ...contentOf(node.alternate, bindings)];
    case "LogicalExpression": return node.operator === "&&"
      ? ["empty", ...contentOf(node.right, bindings)]
      : [...contentOf(node.left, bindings), ...contentOf(node.right, bindings)];
    case "Identifier": {
      if (node.name === "undefined") return ["empty"];
      return contentOf(bindings.get(node.name), without(bindings, node.name));
    }
    case "JSXText":
    case "StringLiteral": return [node.value.trim() ? "text" : "empty"];
    case "BooleanLiteral":
    case "NullLiteral":
    case "JSXEmptyExpression": return ["empty"];
    default: return ["text"];
  }
}

function without(bindings: Bindings, name: string): Bindings {
  const next = new Map(bindings);
  next.delete(name);
  return next;
}

type ClassMode = "all" | "always";

function classTokens(node: Node | null | undefined, bindings: Bindings, mode: ClassMode): string[] {
  switch (node?.type) {
    case "StringLiteral": return node.value.split(/\s+/);
    case "Identifier": {
      const target = bindings.get(node.name);
      return target ? classTokens(target, without(bindings, node.name), mode) : [node.name];
    }
    case "TemplateLiteral": return [
      ...node.quasis.flatMap((part) => part.value.raw.split(/\s+/)),
      ...node.expressions.flatMap((part) => classTokens(part, bindings, mode)),
    ];
    case "BinaryExpression": return node.operator === "+" ? [node.left, node.right].flatMap((part) => classTokens(part, bindings, mode)) : [];
    case "ConditionalExpression": {
      const yes = classTokens(node.consequent, bindings, mode);
      const no = classTokens(node.alternate, bindings, mode);
      if (mode === "all") return [...yes, ...no];
      return yes.filter((token) => no.includes(token));
    }
    case "LogicalExpression": return mode === "all" ? [node.left, node.right].flatMap((part) => classTokens(part, bindings, mode)) : [];
    default: return [];
  }
}

function hasFrame(token: string): boolean {
  if (presets.has(token)) return true;
  const utility = token.split(/:(?![^\[]*\])/).at(-1)?.replace(/^!|!$/g, "") ?? "";
  if (/^(?:border-(?:[xytrblse]-)?0|border-none|ring-0|shadow-none|inset-ring-0|border-transparent)$/.test(utility)) return false;
  return /^(?:frame|notch|border(?:-|$)|(?:inset-)?ring(?:-|$)|(?:inset-)?shadow(?:-|$)|\[(?:border|box-shadow)[-:])/.test(utility);
}

function importedPreset(node: Node, bindings: Map<string, Node | null>): void {
  if (node.type !== "ImportDeclaration" || !node.source.value.endsWith("/ui")) return;
  for (const item of node.specifiers) {
    if (item.type !== "ImportSpecifier" || item.imported.type !== "Identifier" || item.local.name === item.imported.name) continue;
    bindings.set(item.local.name, item.imported);
  }
}

function buttonChildren(node: JSXElement, bindings: Bindings): boolean {
  const { openingElement: tag, children } = node;
  const name = tagName(tag);
  if (name === "IconButton") return true;
  if (name === "ActionButton") return mayBeCompact(tag);
  const role = attribute(tag, "role");
  if (name !== "button" && !(role?.type === "StringLiteral" && role.value === "button")) return false;
  return childrenOf(children, bindings).includes("glyph");
}

function violation(node: JSXElement, bindings: Bindings): string | undefined {
  if (!buttonChildren(node, bindings)) return undefined;
  const { openingElement: tag } = node;
  const classes = attribute(tag, "className");
  const frames = [...new Set(classTokens(classes, bindings, "all").filter(hasFrame))];
  if (frames.length > 0) return `framed icon-only button (${frames.join(", ")})`;
  if (["IconButton", "ActionButton"].includes(tagName(tag))) return undefined;
  const shared = classTokens(classes, bindings, "always").some((token) => token === "iconButton" || token === "icon-action");
  return shared ? undefined : "icon-only button needs IconButton or icon-action";
}

export function auditButtonStyles(source: string, file: string): string[] {
  const ast = parse(source, { sourceType: "module", plugins: ["typescript", "jsx"] });
  const bindings = new Map<string, Node | null>();
  traverseFast(ast, (node) => {
    importedPreset(node, bindings);
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier") {
      bindings.set(node.id.name, bindings.has(node.id.name) ? null : node.init ?? null);
    }
  });
  const failures: string[] = [];
  traverseFast(ast, (node) => {
    if (node.type !== "JSXElement") return;
    const problem = violation(node, bindings);
    if (problem) failures.push(`${file}:${node.loc?.start.line ?? 1}: ${problem}`);
  });
  return failures;
}
