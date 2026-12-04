import { parse } from "@babel/parser";
import { type JSXElement, type JSXOpeningElement, type Node, traverseFast } from "@babel/types";

type Bindings = ReadonlyMap<string, Node | null>;
type Content = "empty" | "glyph" | "text";

const presets = new Set(["button", "ghostButton", "dangerButton", "primaryButton", "field", "tab", "option", "surface", "sysWindow"]);
const glyphs = new Set(["Icon", "svg"]);
const transparent = new Set(["span", "div", "i", "b", "small", "strong", "em", "Spin"]);

const unchecked = Symbol("unchecked spread");
type Attribute = Node | null | undefined | typeof unchecked;

function spreadAttribute(node: Node, name: string, bindings: Bindings): Attribute {
  if (node.type === "Identifier") {
    const target = bindings.get(node.name);
    return target ? spreadAttribute(target, name, without(bindings, node.name)) : unchecked;
  }
  if (node.type !== "ObjectExpression") return unchecked;
  for (const prop of [...node.properties].reverse()) {
    if (prop.type === "SpreadElement") {
      const value = spreadAttribute(prop.argument, name, bindings);
      if (value !== undefined) return value;
    } else if (prop.key.type === "StringLiteral" && prop.key.value === name) {
      return prop.type === "ObjectProperty" ? prop.value : unchecked;
    } else if (!prop.computed && prop.key.type === "Identifier" && prop.key.name === name) {
      return prop.type === "ObjectProperty" ? prop.value : unchecked;
    } else if (prop.computed && prop.key.type !== "StringLiteral") {
      return unchecked;
    }
  }
  return undefined;
}

function attribute(tag: JSXOpeningElement, name: string, bindings: Bindings): Attribute {
  for (const prop of [...tag.attributes].reverse()) {
    if (prop.type === "JSXSpreadAttribute") {
      const value = spreadAttribute(prop.argument, name, bindings);
      if (value !== undefined) return value;
    } else if (prop.name.type === "JSXIdentifier" && prop.name.name === name) {
      return prop.value?.type === "JSXExpressionContainer" ? prop.value.expression : prop.value;
    }
  }
  return undefined;
}

function mayBeCompact(tag: JSXOpeningElement, bindings: Bindings): boolean {
  const show = attribute(tag, "showLabel", bindings);
  if (show === unchecked) return true;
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
  const classes = classTokens(attribute(tag, "className", bindings), bindings, "always") ?? [];
  const hidden = attribute(tag, "hidden", bindings);
  if (classes.includes("sr-only") || classes.includes("hidden") || hidden === null ||
    (hidden !== unchecked && hidden?.type === "BooleanLiteral" && hidden.value)) return ["empty"];
  if (name === "ActionLabel" || name === "ActionButton") {
    if (!mayBeCompact(tag, bindings)) return ["text"];
    return attribute(tag, "showLabel", bindings) === undefined ? ["glyph"] : ["glyph", "text"];
  }
  if (isGlyph(tag, bindings)) return ["glyph"];
  if (transparent.has(name)) return childrenOf(children, bindings);
  return ["text"];
}

function isGlyph(tag: JSXOpeningElement, bindings: Bindings): boolean {
  const name = tagName(tag);
  if (glyphs.has(name) || bindings.get(name)?.type === "ImportSpecifier") return true;
  const member = tag.name;
  return member.type === "JSXMemberExpression" && member.object.type === "JSXIdentifier" &&
    bindings.get(member.object.name)?.type === "ImportNamespaceSpecifier";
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
    case "StringLiteral": {
      const text = node.value.trim();
      if (text === "..." || text === "…") return ["glyph"];
      return [text ? "text" : "empty"];
    }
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

function joinedTokens(parts: readonly Node[], bindings: Bindings, mode: ClassMode): string[] | undefined {
  const tokens: string[] = [];
  for (const part of parts) {
    const next = classTokens(part, bindings, mode);
    if (!next) return undefined;
    tokens.push(...next);
  }
  return tokens;
}

function templateTokens(node: Extract<Node, { type: "TemplateLiteral" }>, bindings: Bindings, mode: ClassMode): string[] | undefined {
  if (node.expressions.some((_, index) => {
    const before = node.quasis[index]?.value.cooked;
    const after = node.quasis[index + 1]?.value.cooked;
    return !(before === "" && index === 0) && !/\s$/.test(before ?? "") ||
      !(after === "" && index === node.expressions.length - 1) && !/^\s/.test(after ?? "");
  })) return undefined;
  const dynamic = joinedTokens(node.expressions, bindings, mode);
  return dynamic && [...node.quasis.flatMap((part) => (part.value.cooked ?? "").split(/\s+/)), ...dynamic];
}

function classTokens(node: Attribute, bindings: Bindings, mode: ClassMode): string[] | undefined {
  if (node === unchecked) return undefined;
  switch (node?.type) {
    case "StringLiteral": return node.value.split(/\s+/);
    case "Identifier": {
      const target = bindings.get(node.name);
      if (target) return classTokens(target, without(bindings, node.name), mode);
      if (node.name === "undefined") return [];
      return node.name === "iconButton" || presets.has(node.name) ? [node.name] : undefined;
    }
    case "TemplateLiteral": return templateTokens(node, bindings, mode);
    case "ConditionalExpression": {
      const yes = classTokens(node.consequent, bindings, mode);
      const no = classTokens(node.alternate, bindings, mode);
      if (!yes || !no) return undefined;
      if (mode === "all") return [...yes, ...no];
      return yes.filter((token) => no.includes(token));
    }
    case "LogicalExpression": {
      if (node.operator === "&&") {
        const right = classTokens(node.right, bindings, mode);
        return mode === "all" || !right ? right : [];
      }
      const left = classTokens(node.left, bindings, mode);
      const right = classTokens(node.right, bindings, mode);
      if (!left || !right) return undefined;
      return mode === "all" ? [...left, ...right] : left.filter((token) => right.includes(token));
    }
    case "NullLiteral":
    case "BooleanLiteral":
    case undefined: return [];
    default: return undefined;
  }
}

function hasFrame(token: string): boolean {
  if (presets.has(token)) return true;
  const utility = token.split(/:(?![^\[]*\])/).at(-1)?.replace(/^!|!$/g, "") ?? "";
  if (/^(?:border-(?:[xytrblse]-)?0|border-none|ring-0|shadow-none|inset-ring-0|border-transparent)$/.test(utility)) return false;
  return /^(?:frame|notch|border(?:-|$)|(?:inset-)?ring(?:-|$)|(?:inset-)?shadow(?:-|$)|\[(?:border|box-shadow)[-:])/.test(utility);
}

function importBindings(node: Node, bindings: Map<string, Node | null>): void {
  if (node.type !== "ImportDeclaration") return;
  for (const item of node.specifiers) {
    if (node.source.value === "lucide-react") {
      bindings.set(item.local.name, item);
      continue;
    }
    if (!node.source.value.endsWith("/ui")) continue;
    if (item.type !== "ImportSpecifier" || item.imported.type !== "Identifier" || item.local.name === item.imported.name) continue;
    bindings.set(item.local.name, item.imported);
  }
}

function buttonChildren(node: JSXElement, bindings: Bindings): boolean {
  const { openingElement: tag, children } = node;
  const name = tagName(tag);
  if (name === "IconButton") return true;
  if (name === "ActionButton") return mayBeCompact(tag, bindings);
  const role = attribute(tag, "role", bindings);
  if (name !== "button" && !(role !== unchecked && role?.type === "StringLiteral" && role.value === "button")) return false;
  return childrenOf(children, bindings).includes("glyph");
}

function violation(node: JSXElement, bindings: Bindings): string | undefined {
  if (!buttonChildren(node, bindings)) return undefined;
  const { openingElement: tag } = node;
  const classes = attribute(tag, "className", bindings);
  if (classes === unchecked) return "icon-only button has an unchecked className spread";
  const tokens = classTokens(classes, bindings, "all");
  if (!tokens) return "icon-only button has an unchecked className value";
  const frames = [...new Set(tokens.filter(hasFrame))];
  if (frames.length > 0) return `framed icon-only button (${frames.join(", ")})`;
  if (["IconButton", "ActionButton"].includes(tagName(tag))) return undefined;
  const shared = classTokens(classes, bindings, "always")?.some((token) => token === "iconButton" || token === "icon-action");
  return shared ? undefined : "icon-only button needs IconButton or icon-action";
}

export function auditButtonStyles(source: string, file: string): string[] {
  const ast = parse(source, { sourceType: "module", plugins: ["typescript", "jsx"] });
  const bindings = new Map<string, Node | null>();
  traverseFast(ast, (node) => {
    importBindings(node, bindings);
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier") {
      bindings.set(node.id.name, bindings.has(node.id.name) ? null : node.init ?? null);
    }
  });
  if (file === "components/ActionButton.tsx" || file === "components/IconButton.tsx") {
    bindings.set("className", { type: "StringLiteral", value: "" });
  }
  const failures: string[] = [];
  traverseFast(ast, (node) => {
    if (node.type !== "JSXElement") return;
    const problem = violation(node, bindings);
    if (problem) failures.push(`${file}:${node.loc?.start.line ?? 1}: ${problem}`);
  });
  return failures;
}
