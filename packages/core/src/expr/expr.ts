import { type ASTNode, parse } from "@marcbachmann/cel-js";

export const EXPR_MAX_LENGTH = 512;
export const EXPR_MAX_DEPTH = 12;
export const EXPR_MAX_NODES = 64;
export const EXPR_ROOTS = ["event", "eventName", "quest", "facts", "labels", "steps", "input"] as const;

const COMPARE = new Set(["==", "!=", "<", "<=", ">", ">="]);

export class ExprError extends Error {
  constructor(
    message: string,
    readonly offset?: number,
  ) {
    super(message);
  }
}

export interface Expr {
  readonly source: string;
  evaluate(context: Record<string, unknown>): boolean;
}

interface Walk {
  nodes: number;
  fail: (message: string, node: ASTNode) => never;
}

function describe(node: ASTNode): string {
  switch (node.op) {
    case "call":
      return `call to ${String(node.args[0])}()`;
    case "rcall":
      return `method call .${String(node.args[0])}()`;
    case "?:":
      return "a ternary";
    case "list":
      return "a list literal outside of in";
    case "map":
      return "a map literal";
    case "+":
    case "-":
    case "*":
    case "/":
    case "%":
      return `arithmetic (${node.op})`;
    default:
      return `"${node.op}"`;
  }
}

function literalOf(node: ASTNode): boolean {
  if (node.op === "value") return true;
  return node.op === "-_" && node.args.op === "value" && typeof node.args.args === "number";
}

function field(node: ASTNode, walk: Walk, depth: number): void {
  visit(node, walk, depth, "field");
}

function select(node: ASTNode, walk: Walk, depth: number): void {
  switch (node.op) {
    case "id":
      if (!(EXPR_ROOTS as readonly string[]).includes(node.args)) {
        walk.fail(`unknown variable "${node.args}" (allowed: ${EXPR_ROOTS.join(", ")})`, node);
      }
      return;
    case ".":
      field(node.args[0], walk, depth + 1);
      return;
    case "[]":
      field(node.args[0], walk, depth + 1);
      if (!literalOf(node.args[1])) walk.fail("an index must be a literal", node.args[1]);
      return;
    case "call":
      walk.fail(`${describe(node)} is not allowed; only has(field.path)`, node);
      return;
    default:
      walk.fail(`${describe(node)} is not allowed; only field reads and literals`, node);
  }
}

function listOf(node: ASTNode, walk: Walk): void {
  if (node.op !== "list") return;
  for (const item of node.args) {
    walk.nodes++;
    if (walk.nodes > EXPR_MAX_NODES) walk.fail(`the expression has more than ${String(EXPR_MAX_NODES)} nodes`, item);
    if (!literalOf(item)) walk.fail("a list may only hold literals", item);
  }
}

function operand(node: ASTNode, walk: Walk, depth: number): void {
  if (literalOf(node)) return;
  select(node, walk, depth);
}

function visit(node: ASTNode, walk: Walk, depth: number, mode: "expr" | "field"): void {
  walk.nodes++;
  if (walk.nodes > EXPR_MAX_NODES) walk.fail(`the expression has more than ${String(EXPR_MAX_NODES)} nodes`, node);
  if (depth > EXPR_MAX_DEPTH) walk.fail(`the expression is nested deeper than ${String(EXPR_MAX_DEPTH)} levels`, node);
  if (mode === "field") {
    select(node, walk, depth);
    return;
  }
  switch (node.op) {
    case "&&":
    case "||":
      visit(node.args[0], walk, depth + 1, "expr");
      visit(node.args[1], walk, depth + 1, "expr");
      return;
    case "!_":
      visit(node.args, walk, depth + 1, "expr");
      return;
    case "in":
      operand(node.args[0], walk, depth + 1);
      if (node.args[1].op === "list") listOf(node.args[1], walk);
      else operand(node.args[1], walk, depth + 1);
      return;
    case "call": {
      const [name, args] = node.args;
      if (name !== "has" || args.length !== 1 || args[0]?.op !== ".")
        walk.fail(`${describe(node)} is not allowed; only has(field.path)`, node);
      for (const arg of args) select(arg, walk, depth + 1);
      return;
    }
    case "value":
      if (typeof node.args !== "boolean") walk.fail("a bare literal is not a condition", node);
      return;
    case "id":
    case ".":
    case "[]":
      select(node, walk, depth);
      return;
    default:
      if (COMPARE.has(node.op)) {
        const [left, right] = node.args as [ASTNode, ASTNode];
        operand(left, walk, depth + 1);
        operand(right, walk, depth + 1);
        return;
      }
      walk.fail(`${describe(node)} is not allowed; use field reads, literals, == != < <= > >=, in, && || ! and has()`, node);
  }
}

export function parseExpr(source: string): Expr {
  if (source.trim() === "") throw new ExprError("an expression cannot be empty");
  if (source.length > EXPR_MAX_LENGTH) throw new ExprError(`an expression is limited to ${String(EXPR_MAX_LENGTH)} characters`);
  let compiled: ReturnType<typeof parse>;
  try {
    compiled = parse(source);
  } catch (error) {
    throw new ExprError(error instanceof Error ? (error.message.split("\n")[0] ?? "invalid expression") : "invalid expression");
  }
  const walk: Walk = {
    nodes: 0,
    fail: (message, node) => {
      throw new ExprError(message, node.start);
    },
  };
  visit(compiled.ast, walk, 0, "expr");
  return {
    source,
    evaluate(context) {
      let value: unknown;
      try {
        value = compiled(context);
      } catch (error) {
        throw new ExprError(error instanceof Error ? (error.message.split("\n")[0] ?? "evaluation failed") : "evaluation failed");
      }
      if (typeof value !== "boolean") throw new ExprError("the expression must evaluate to true or false");
      return value;
    },
  };
}

export function exprProblem(source: string): string | undefined {
  try {
    parseExpr(source);
    return undefined;
  } catch (error) {
    return error instanceof ExprError ? error.message : String(error);
  }
}
